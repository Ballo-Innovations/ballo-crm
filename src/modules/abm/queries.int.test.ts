import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { getAbmAccount, listStrategicAccounts } from "./queries";
import type { AbmParams } from "./types";

// E3-03: the ABM tab lists only Tier 1 and Tier 2 accounts with ARR (active subscriptions) and
// open pipeline (deals not won or lost); only ADMIN, MANAGER and MARKETING may read it.
// Builds its own users and accounts (CI's database is empty) and removes them afterwards.
const TAG = `abm${Date.now().toString(36)}`;
let org: TestOrg;
let admin: SessionUser;
let marketing: SessionUser;
let rep: SessionUser;
let legal: SessionUser;
let tier1Id = "";
let tier3Id = "";
const PRODUCT = `${TAG}-P`;

const params = (over: Partial<AbmParams> = {}): AbmParams => ({
  q: TAG,
  tier: [],
  sort: "arr",
  dir: "desc",
  ...over,
});

async function caught(p: Promise<unknown>): Promise<AppError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof AppError) return e;
    throw e;
  }
  throw new Error("expected an AppError");
}

beforeAll(async () => {
  org = await createTestOrg(TAG);
  admin = await org.user("admin", "ADMIN");
  marketing = await org.user("mkt", "MARKETING");
  rep = await org.user("rep", "REP");
  legal = await org.user("legal", "LEGAL");

  const mkAccount = async (name: string, tier: "TIER1" | "TIER2" | "TIER3", engagement: number) => {
    const a = await org.db.account.create({
      data: {
        name: `${TAG} ${name}`,
        sector: "BANKING",
        tier,
        engagementScore: engagement,
        ownerId: admin.id,
      },
    });
    return a.id;
  };
  await org.db.product.create({
    data: { code: PRODUCT, name: `${TAG} Fibre`, category: "Connectivity", listPrice: 1_000_00 },
  });
  tier1Id = await mkAccount("Zambezi Bank", "TIER1", 70);
  const tier2Id = await mkAccount("Lusaka Mills", "TIER2", 40);
  tier3Id = await mkAccount("Corner Shop", "TIER3", 10);

  await org.db.subscription.createMany({
    data: [
      {
        accountId: tier1Id,
        productCode: PRODUCT,
        annualValue: 5_000_000_00,
        active: true,
        startDate: new Date("2025-01-01"),
      },
      {
        accountId: tier1Id,
        productCode: PRODUCT,
        annualValue: 1_000_000_00,
        active: false,
        startDate: new Date("2024-01-01"),
      },
      {
        accountId: tier2Id,
        productCode: PRODUCT,
        annualValue: 2_000_000_00,
        active: true,
        startDate: new Date("2025-01-01"),
      },
      {
        accountId: tier3Id,
        productCode: PRODUCT,
        annualValue: 9_000_000_00,
        active: true,
        startDate: new Date("2025-01-01"),
      },
    ],
  });
  const opp = (
    accountId: string,
    name: string,
    amount: number,
    stage: "QUALIFY" | "NEGOTIATE" | "CLOSED_WON",
  ) =>
    org.db.opportunity.create({
      data: {
        accountId,
        name: `${TAG} ${name}`,
        amount,
        stage,
        ownerId: admin.id,
        closeDate: new Date("2027-01-31"),
      },
    });
  const open = await opp(tier1Id, "Racks", 300_000_00, "NEGOTIATE");
  await opp(tier1Id, "Fibre", 200_000_00, "QUALIFY");
  await opp(tier1Id, "Won deal", 900_000_00, "CLOSED_WON");

  const contact = await org.db.contact.create({
    data: {
      accountId: tier1Id,
      firstName: "Ruth",
      lastName: `${TAG}Phiri`,
      title: "CFO",
      stance: "SUPPORTER",
    },
  });
  await org.db.committeeMember.create({
    data: { opportunityId: open.id, contactId: contact.id, role: "ECONOMIC_BUYER", engaged: true },
  });
  await org.db.accountPlan.create({
    data: {
      accountId: tier1Id,
      objectives: "Grow colocation",
      strategy: "Land the CFO",
      playbook: [{ task: "Book a DC tour", done: false, dueDate: "2026-12-15" }],
    },
  });
});

afterAll(() => org.remove());

describe("listStrategicAccounts", () => {
  it("lists only Tier 1 and Tier 2 accounts, with ARR and open pipeline, ARR highest first", async () => {
    const res = await listStrategicAccounts(admin, params());
    expect(res.rows.map((r) => r.name)).toEqual([`${TAG} Zambezi Bank`, `${TAG} Lusaka Mills`]);
    expect(res.rows[0]).toMatchObject({
      sector: "BANKING",
      tier: "TIER1",
      owner: `${TAG} admin`,
      engagementScore: 70,
      arr: 5_000_000_00,
      pipeline: 500_000_00,
    });
    expect(res.rows[1]).toMatchObject({ tier: "TIER2", arr: 2_000_000_00, pipeline: 0 });
    expect(res.total).toBe(2);
    expect(res.rows.some((r) => r.id === tier3Id)).toBe(false);
  });

  it("searches and sorts", async () => {
    const mills = await listStrategicAccounts(admin, params({ q: `${TAG} mills` }));
    expect(mills.rows.map((r) => r.name)).toEqual([`${TAG} Lusaka Mills`]);
    const byEngagement = await listStrategicAccounts(
      marketing,
      params({ sort: "engagement", dir: "asc" }),
    );
    expect(byEngagement.rows.map((r) => r.engagementScore)).toEqual([40, 70]);
  });

  it("is forbidden for REP and LEGAL", async () => {
    expect((await caught(listStrategicAccounts(rep, params()))).code).toBe("FORBIDDEN");
    expect((await caught(listStrategicAccounts(legal, params()))).code).toBe("FORBIDDEN");
  });
});

// Page review (16 Dec 2026): each key account row carries committee coverage on its biggest
// open deal, plan progress with overdue tasks, and why it needs attention; the list filters to
// Mine and Needs attention, sorts by coverage and plan progress, and returns tier counts and
// the KPIs. The plan's one task is due 2026-12-15 (Lusaka).
describe("listStrategicAccounts: coverage, plan progress and attention", () => {
  const NOW = new Date("2026-12-16T09:00:00Z");
  const BEFORE_DUE = new Date("2026-12-15T09:00:00Z");
  const named = (res: { rows: { name: string }[] }) => res.rows.map((r) => r.name);

  it("returns coverage on the biggest open deal and plan progress with overdue tasks", async () => {
    const res = await listStrategicAccounts(admin, params(), NOW);
    expect(res.rows.find((r) => r.id === tier1Id)).toMatchObject({
      ownerId: admin.id,
      openDeals: 2,
      committee: {
        dealName: `${TAG} Racks`,
        coverage: 40,
        missing: ["CHAMPION", "TECHNICAL_BUYER", "PROCUREMENT"],
      },
      plan: { done: 0, total: 1, overdue: 1, nextDue: "2026-12-15" },
      attention: ["late"],
    });
    expect(res.rows.find((r) => r.name === `${TAG} Lusaka Mills`)).toMatchObject({
      openDeals: 0,
      committee: null,
      plan: null,
      attention: ["plan"],
    });
  });

  it("counts a task as overdue only once its due date has passed", async () => {
    const res = await listStrategicAccounts(admin, params(), BEFORE_DUE);
    const zambezi = res.rows.find((r) => r.id === tier1Id);
    expect(zambezi?.plan).toMatchObject({ overdue: 0 });
    expect(zambezi?.attention).toEqual([]);
  });

  it("filters to the accounts needing attention and to my own", async () => {
    const needs = await listStrategicAccounts(admin, params({ needs: true }), BEFORE_DUE);
    expect(named(needs)).toEqual([`${TAG} Lusaka Mills`]);
    expect(needs.attentionCount).toBe(1);
    expect(named(await listStrategicAccounts(admin, params({ who: "me" }), NOW))).toHaveLength(2);
    expect((await listStrategicAccounts(marketing, params({ who: "me" }), NOW)).rows).toEqual([]);
  });

  it("sorts by coverage (no open deal last) and by plan progress (no plan first)", async () => {
    const byCoverage = await listStrategicAccounts(
      admin,
      params({ sort: "coverage", dir: "asc" }),
      NOW,
    );
    expect(named(byCoverage)).toEqual([`${TAG} Zambezi Bank`, `${TAG} Lusaka Mills`]);
    const byPlan = await listStrategicAccounts(admin, params({ sort: "plan", dir: "asc" }), NOW);
    expect(named(byPlan)).toEqual([`${TAG} Lusaka Mills`, `${TAG} Zambezi Bank`]);
  });

  it("counts each tier before the tier filter, and sums the KPIs over every key account", async () => {
    const res = await listStrategicAccounts(admin, params({ tier: ["TIER2"] }), NOW);
    expect(named(res)).toEqual([`${TAG} Lusaka Mills`]);
    expect(res.tierCounts).toEqual({ TIER1: 1, TIER2: 1, TIER3: 0 });
    expect(res.summary).toEqual({
      total: 2,
      tier1: 1,
      tier2: 1,
      arr: 7_000_000_00,
      pipeline: 500_000_00,
      openDeals: 2,
      avgCoverage: 40,
      fullyMapped: 0,
      withDeals: 1,
      plans: 1,
      overdue: 1,
    });
  });

  it("does not flag a missing economic buyer where buying committees are switched off", async () => {
    const racks = await org.db.opportunity.findFirstOrThrow({ where: { name: `${TAG} Racks` } });
    await org.db.committeeMember.updateMany({
      where: { opportunityId: racks.id },
      data: { role: "CHAMPION" },
    });
    try {
      const on = await listStrategicAccounts(admin, params(), BEFORE_DUE);
      expect(on.rows.find((r) => r.id === tier1Id)?.attention).toEqual(["eb"]);
      await db.organisation.update({
        where: { id: org.id },
        data: { disabledFeatures: ["buyingCommittee"] },
      });
      const off = await listStrategicAccounts(admin, params(), BEFORE_DUE);
      expect(off.rows.find((r) => r.id === tier1Id)?.attention).toEqual([]);
    } finally {
      await db.organisation.update({ where: { id: org.id }, data: { disabledFeatures: [] } });
      await org.db.committeeMember.updateMany({
        where: { opportunityId: racks.id },
        data: { role: "ECONOMIC_BUYER" },
      });
    }
  });
});

describe("getAbmAccount", () => {
  it("returns the open deals with their committee, and the account plan", async () => {
    const a = await getAbmAccount(marketing, tier1Id);
    expect(a).toMatchObject({ name: `${TAG} Zambezi Bank`, tier: "TIER1", owner: `${TAG} admin` });
    expect(a?.deals.map((d) => d.name)).toEqual([`${TAG} Racks`, `${TAG} Fibre`]);
    expect(a?.deals[0]?.committee.members).toEqual([
      {
        id: expect.any(String),
        contactId: expect.any(String),
        name: `Ruth ${TAG}Phiri`,
        title: "CFO",
        stance: "SUPPORTER",
        role: "ECONOMIC_BUYER",
        engaged: true,
      },
    ]);
    expect(a?.deals[0]?.committee.contacts).toHaveLength(1);
    expect(a?.plan).toMatchObject({
      objectives: "Grow colocation",
      strategy: "Land the CFO",
      playbook: [{ task: "Book a DC tour", done: false, dueDate: "2026-12-15" }],
    });
  });

  it("is null for a Tier 3 account or an unknown id, and forbidden for a rep", async () => {
    expect(await getAbmAccount(admin, tier3Id)).toBeNull();
    expect(await getAbmAccount(admin, "nope")).toBeNull();
    expect((await caught(getAbmAccount(rep, tier1Id))).code).toBe("FORBIDDEN");
  });
});
