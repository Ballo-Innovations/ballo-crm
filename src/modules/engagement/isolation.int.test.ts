import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { logEngagementEvent, recomputeAccountEngagementScore } from "./mutations";
import { listAccountChoices, listEngagementEvents } from "./queries";
import { parseEngagementListParams } from "./service";

// ADR-005: one organisation never sees or changes another's engagement events or scores. Two
// organisations hold the same kind of data; the user of A is an ADMIN, so no role filter is what
// hides B's rows.
const TAG = `ei${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const NOW = new Date("2026-11-30T10:00:00.000Z");

type World = {
  org: TestOrg;
  admin: SessionUser;
  accountId: string;
  contactId: string;
  oppId: string;
  eventId: string;
};
let a: World;
let b: World;

async function world(suffix: string): Promise<World> {
  const org = await createTestOrg(`${TAG}${suffix}`);
  const admin = await org.user("admin", "ADMIN");
  const account = await org.db.account.create({
    data: {
      name: `${TAG} Copperbelt Mining`,
      sector: "MINING",
      ownerId: admin.id,
      engagementScore: 25,
    },
  });
  const contact = await org.db.contact.create({
    data: { accountId: account.id, firstName: "Mwila", lastName: "Banda" },
  });
  const opp = await org.db.opportunity.create({
    data: {
      accountId: account.id,
      name: `${TAG} Colocation`,
      ownerId: admin.id,
      amount: 100_000_00,
      closeDate: new Date("2027-01-31T00:00:00Z"),
    },
  });
  const event = await org.db.engagementEvent.create({
    data: {
      accountId: account.id,
      type: "DC_TOUR",
      title: `${TAG} Data-centre tour`,
      occurredAt: new Date("2026-11-20T10:00:00Z"),
    },
  });
  return {
    org,
    admin,
    accountId: account.id,
    contactId: contact.id,
    oppId: opp.id,
    eventId: event.id,
  };
}

/** Everything B holds, read on the platform client by organisation, to compare before and after. */
async function snapshot(organisationId: string) {
  const where = { organisationId };
  const orderBy = { id: "asc" } as const;
  return {
    accounts: await db.account.findMany({ where, orderBy }),
    opportunities: await db.opportunity.findMany({ where, orderBy }),
    events: await db.engagementEvent.findMany({ where, orderBy }),
    audit: await db.auditLog.count({ where }),
  };
}

async function caught(p: Promise<unknown>): Promise<AppError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof AppError) return e;
    throw e;
  }
  throw new Error("expected an AppError");
}

const input = (over: Record<string, string>) => ({
  type: "DEMO",
  accountId: a.accountId,
  contactId: "",
  opportunityId: "",
  title: `${TAG} Taken over`,
  productCode: "",
  date: "2026-11-30",
  body: "",
  ...over,
});

let before: Awaited<ReturnType<typeof snapshot>>;

beforeAll(async () => {
  a = await world("a");
  b = await world("b");
  before = await snapshot(b.org.id);
});

afterAll(async () => {
  await a?.org.remove();
  await b?.org.remove();
});

describe("engagement queries across organisations", () => {
  it("lists only the caller's organisation's events", async () => {
    const r = await listEngagementEvents(a.admin, parseEngagementListParams({}));
    expect(r.rows.map((x) => x.id)).toEqual([a.eventId]);
    expect(r).toMatchObject({ total: 1, grandTotal: 1 });
  });

  it("offers only the caller's organisation's accounts, contacts and deals to log against", async () => {
    expect(await listAccountChoices(a.admin)).toEqual([
      {
        id: a.accountId,
        name: `${TAG} Copperbelt Mining`,
        contacts: [{ id: a.contactId, name: "Mwila Banda" }],
        opportunities: [{ id: a.oppId, name: `${TAG} Colocation` }],
      },
    ]);
  });
});

describe("engagement writes across organisations", () => {
  it("refuses to log on another organisation's account, as on one that does not exist", async () => {
    const e = await caught(logEngagementEvent(a.admin, input({ accountId: b.accountId }), NOW));
    expect(e.code).toBe("VALIDATION");
    expect(e.fields).toHaveProperty("accountId");
  });

  it("refuses another organisation's contact or deal on the caller's own account", async () => {
    const c = await caught(logEngagementEvent(a.admin, input({ contactId: b.contactId }), NOW));
    expect(c.fields).toHaveProperty("contactId");
    const o = await caught(logEngagementEvent(a.admin, input({ opportunityId: b.oppId }), NOW));
    expect(o.fields).toHaveProperty("opportunityId");
    expect(await a.org.db.engagementEvent.count()).toBe(1);
  });

  it("cannot recompute another organisation's account score through its own client", async () => {
    await expect(
      recomputeAccountEngagementScore(a.org.db, b.accountId, { now: NOW }),
    ).rejects.toThrow();
  });

  it("leaves the other organisation's rows unchanged", async () => {
    expect(await snapshot(b.org.id)).toEqual(before);
  });
});
