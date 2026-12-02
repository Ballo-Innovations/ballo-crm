import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { createContact, deleteContact, updateContact } from "./mutations";
import {
  canEditAccount,
  getAccountOverview,
  listAccounts,
  listContacts,
  listServices,
  listTimeline,
} from "./queries";
import { parseListParams } from "./service";

// ADR-005: one organisation never sees or changes another's accounts and contacts. Two
// organisations hold the same kind of data; the user of A is an ADMIN, so no role filter is what
// hides B's rows.
const TAG = `ai${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

type World = {
  org: TestOrg;
  admin: SessionUser;
  accountId: string;
  contactId: string;
  product: string;
};
let a: World;
let b: World;

async function world(suffix: string, contactLastName: string): Promise<World> {
  const org = await createTestOrg(`${TAG}${suffix}`);
  const admin = await org.user("admin", "ADMIN");
  const product = `${TAG}-${suffix.toUpperCase()}`;
  await org.db.product.create({
    data: { code: product, name: `${TAG} Fibre`, category: "Connectivity", listPrice: 1 },
  });
  const account = await org.db.account.create({
    data: { name: `${TAG} Kafue Foods`, sector: "RETAIL", city: "Lusaka", ownerId: admin.id },
  });
  await org.db.subscription.create({
    data: {
      accountId: account.id,
      productCode: product,
      annualValue: 21_000_000,
      startDate: new Date("2026-01-01"),
    },
  });
  const contact = await org.db.contact.create({
    data: { accountId: account.id, firstName: "Natasha", lastName: contactLastName },
  });
  await org.db.engagementEvent.create({
    data: {
      accountId: account.id,
      type: "MEETING",
      title: `${TAG} Budget meeting`,
      occurredAt: new Date("2026-11-24T09:00:00Z"),
    },
  });
  return { org, admin, accountId: account.id, contactId: contact.id, product };
}

/** Everything B holds, read on the platform client by organisation, to compare before and after. */
async function snapshot(organisationId: string) {
  const where = { organisationId };
  const orderBy = { id: "asc" } as const;
  return {
    accounts: await db.account.findMany({ where, orderBy }),
    contacts: await db.contact.findMany({ where, orderBy }),
    subscriptions: await db.subscription.findMany({ where, orderBy }),
    events: await db.engagementEvent.findMany({ where, orderBy }),
    audit: await db.auditLog.count({ where }),
  };
}

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    if (e instanceof AppError) return e.code;
    throw e;
  }
  return "NO_ERROR";
}

const contactInput = {
  firstName: "Taken",
  lastName: "Over",
  title: "",
  email: "",
  phone: "",
  influence: "1",
  stance: "SKEPTIC",
};

let before: Awaited<ReturnType<typeof snapshot>>;

beforeAll(async () => {
  a = await world("a", "Mwale");
  b = await world("b", `${TAG}Tembo`);
  before = await snapshot(b.org.id);
});

afterAll(async () => {
  await a?.org.remove();
  await b?.org.remove();
});

describe("accounts queries across organisations", () => {
  it("lists only the caller's organisation's accounts", async () => {
    const r = await listAccounts(a.admin, parseListParams({}));
    expect(r.rows.map((x) => x.id)).toEqual([a.accountId]);
    expect(r).toMatchObject({ total: 1, grandTotal: 1 });
  });

  it("does not find another organisation's account through a contact search", async () => {
    expect((await listAccounts(a.admin, parseListParams({ q: `${TAG}Tembo` }))).total).toBe(0);
    expect((await listAccounts(b.admin, parseListParams({ q: `${TAG}Tembo` }))).total).toBe(1);
  });

  it("answers null for every tab of another organisation's account", async () => {
    expect(await getAccountOverview(a.admin, b.accountId)).toBeNull();
    expect(await listContacts(a.admin, b.accountId)).toBeNull();
    expect(await listServices(a.admin, b.accountId)).toBeNull();
    expect(await listTimeline(a.admin, b.accountId, { types: [], limit: 20 })).toBeNull();
    expect(await canEditAccount(a.admin, b.accountId)).toBe(false);
    // and the same id is there for its own organisation
    expect(await getAccountOverview(b.admin, b.accountId)).not.toBeNull();
    expect(await canEditAccount(b.admin, b.accountId)).toBe(true);
  });

  it("offers only the caller's organisation's catalogue as whitespace", async () => {
    const s = await listServices(a.admin, a.accountId);
    const codes = [...s!.active.map((x) => x.code), ...s!.whitespace.map((x) => x.code)];
    expect(codes).toEqual([a.product]);
  });
});

describe("accounts writes across organisations", () => {
  it("answers NOT_FOUND when adding a contact to another organisation's account", async () => {
    expect(await code(createContact(a.admin, b.accountId, contactInput))).toBe("NOT_FOUND");
  });

  it("answers NOT_FOUND when changing or deleting another organisation's contact", async () => {
    expect(await code(updateContact(a.admin, b.contactId, contactInput))).toBe("NOT_FOUND");
    expect(await code(deleteContact(a.admin, b.contactId))).toBe("NOT_FOUND");
  });

  it("leaves the other organisation's rows unchanged", async () => {
    expect(await snapshot(b.org.id)).toEqual(before);
  });
});
