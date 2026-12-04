import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import type { AppError } from "@/lib/errors";
import { formatterFor, getOrganisationLocale } from "@/lib/organisation";
import { createProduct } from "@/modules/cims/mutations";
import { createOpportunity } from "@/modules/pipeline/mutations";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { updateOrganisationLocale } from "./mutations";
import { getOrganisationSettings } from "./queries";

// E12-16: each organisation sets its currency and time zone. Money stays integer minor units
// and is never converted; another organisation's settings never change.
const TAG = `lc${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;

let orgA: TestOrg;
let orgB: TestOrg;
let empty: TestOrg;
let adminA: SessionUser;
let repA: SessionUser;
let adminB: SessionUser;
let adminEmpty: SessionUser;
let accountA: string;

beforeAll(async () => {
  orgA = await createTestOrg(`${TAG}a`, `${TAG} A Ltd`);
  orgB = await createTestOrg(`${TAG}b`, `${TAG} B Ltd`);
  empty = await createTestOrg(`${TAG}e`, `${TAG} Empty Ltd`);
  adminA = await orgA.user("admin", "ADMIN");
  repA = await orgA.user("rep", "REP");
  adminB = await orgB.user("admin", "ADMIN");
  adminEmpty = await empty.user("admin", "ADMIN");
  accountA = (
    await orgA.db.account.create({
      data: { name: `${TAG} Kafue Foods`, sector: "RETAIL", ownerId: repA.id },
    })
  ).id;
  await orgA.db.opportunity.create({
    data: {
      name: `${TAG} Racks`,
      accountId: accountA,
      ownerId: repA.id,
      amount: 25_000_000,
      closeDate: new Date("2027-01-31"),
    },
  });
});

afterAll(async () => {
  await orgA.remove();
  await orgB.remove();
  await empty.remove();
});

describe("defaults", () => {
  it("a new organisation is in Zambian kwacha and Lusaka time", async () => {
    expect(await getOrganisationLocale(orgB.id)).toEqual({
      currency: "ZMW",
      timeZone: "Africa/Lusaka",
    });
    const settings = await getOrganisationSettings(adminB);
    expect(settings).toMatchObject({ currency: "ZMW", timeZone: "Africa/Lusaka", hasMoney: false });
    expect(settings.currencies.some((c) => c.value === "USD")).toBe(true);
    expect(settings.timeZones.some((z) => z.value === "America/New_York")).toBe(true);
  });
});

describe("updateOrganisationLocale", () => {
  it("is for admins only", async () => {
    const err = await caught(
      updateOrganisationLocale(repA, { currency: "ZMW", timeZone: "Europe/London" }),
    );
    expect(err.code).toBe("FORBIDDEN");
  });

  it("refuses a currency or zone Intl does not know", async () => {
    const err = await caught(
      updateOrganisationLocale(adminA, { currency: "XYZ", timeZone: "Mars/Base" }),
    );
    expect(err.code).toBe("VALIDATION");
    expect(Object.keys(err.fields ?? {}).sort()).toEqual(["currency", "timeZone"]);
  });

  it("changes the time zone alone without a confirmation, and audits it", async () => {
    await updateOrganisationLocale(adminA, { currency: "ZMW", timeZone: "Europe/London" });
    expect(await getOrganisationLocale(orgA.id)).toEqual({
      currency: "ZMW",
      timeZone: "Europe/London",
    });
    const audit = await orgA.db.auditLog.findFirst({
      where: { entity: "Organisation", entityId: orgA.id },
      orderBy: { at: "desc" },
    });
    expect(audit).toMatchObject({ action: "UPDATE", actorId: adminA.id });
  });

  it("with money recorded, a change of currency needs the admin's confirmation", async () => {
    const err = await caught(
      updateOrganisationLocale(adminA, { currency: "USD", timeZone: "Europe/London" }),
    );
    expect(err.code).toBe("VALIDATION");
    expect(err.fields?.currency).toMatch(/not converted/);
    expect((await getOrganisationLocale(orgA.id)).currency).toBe("ZMW");
  });

  it("refuses a currency with other decimals once money is recorded", async () => {
    const err = await caught(
      updateOrganisationLocale(adminA, {
        currency: "JPY",
        timeZone: "Europe/London",
        confirmCurrency: true,
      }),
    );
    expect(err.fields?.currency).toMatch(/decimals/);
  });

  it("once confirmed, shows the same stored amount in the new currency, unconverted", async () => {
    await updateOrganisationLocale(adminA, {
      currency: "USD",
      timeZone: "America/New_York",
      confirmCurrency: "on",
    });
    const deal = await orgA.db.opportunity.findFirstOrThrow({ where: { name: `${TAG} Racks` } });
    expect(deal.amount).toBe(25_000_000);
    const fmt = await formatterFor(orgA.id);
    expect(fmt.money(deal.amount)).toBe("$250,000");
    expect(fmt.day(deal.closeDate)).toBe("31 Jan 2027");
  });

  it("an organisation with no money may pick any currency", async () => {
    await updateOrganisationLocale(adminEmpty, { currency: "JPY", timeZone: "Asia/Tokyo" });
    expect(await getOrganisationLocale(empty.id)).toEqual({
      currency: "JPY",
      timeZone: "Asia/Tokyo",
    });
  });

  it("never touches another organisation", async () => {
    expect(await getOrganisationLocale(orgB.id)).toEqual({
      currency: "ZMW",
      timeZone: "Africa/Lusaka",
    });
    const b = await db.organisation.findUniqueOrThrow({ where: { id: orgB.id } });
    expect(b).toMatchObject({ currency: "ZMW", timeZone: "Africa/Lusaka" });
  });
});

describe("money typed in the organisation's currency is stored as its minor units", () => {
  it("dollars keep two decimals", async () => {
    const o = await createOpportunity(repA, {
      accountId: accountA,
      name: `${TAG} Cloud`,
      amount: "1,200.50",
      closeDate: "2027-02-28",
    });
    expect(o.amount).toBe(120_050);
  });

  it("a product's list price too", async () => {
    const p = await createProduct(adminA, {
      code: `P${TAG}`.slice(0, 16).toUpperCase(),
      name: `${TAG} Box`,
      category: "Goods",
      listPrice: "$48,000.25",
    });
    expect(p.listPrice).toBe(4_800_025);
  });

  it("yen have none", async () => {
    const rep = await empty.user("rep", "REP");
    const account = await empty.db.account.create({
      data: { name: `${TAG} Tokyo Co`, sector: "RETAIL", ownerId: rep.id },
    });
    const o = await createOpportunity(rep, {
      accountId: account.id,
      name: `${TAG} Yen deal`,
      amount: "250,000",
      closeDate: "2027-02-28",
    });
    expect(o.amount).toBe(250_000);
    expect((await formatterFor(empty.id)).money(o.amount)).toBe("¥250,000");
  });
});
