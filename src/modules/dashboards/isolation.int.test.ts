import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { ensureCatalogue } from "@/test/catalogue";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { getExecutiveDashboard, getSalesDashboard, getSectorDrilldown, getVsi } from "./queries";

// ADR-005: every dashboard is computed from the viewer's organisation alone. Two organisations
// hold the same kind of data in the same sector with different amounts, so each figure below
// is exact: one ngwee of the other organisation's data would change it. The module has no
// lookups by id and no writes, so lists and totals are all there is to prove.
const TAG = `di${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const NOW = new Date();
const DAY = 86_400_000;
let orgA: TestOrg;
let orgB: TestOrg;
let managerA: SessionUser;
let adminA: SessionUser;
let managerB: SessionUser;
const made = {
  a: { account: "", deals: [] as string[] },
  b: { account: "", deals: [] as string[] },
};

type Amounts = { arr: number; open: number; won: number };
const A: Amounts = { arr: 150_000_00, open: 300_000_00, won: 500_000_00 };
const B: Amounts = { arr: 7_777_000_00, open: 9_999_000_00, won: 8_888_000_00 };

async function seed(org: TestOrg, label: string, n: Amounts, tour: boolean) {
  await ensureCatalogue(org.db);
  const rep = await org.user("rep", "REP", "team");
  const account = await org.db.account.create({
    data: { name: `${TAG} ${label} Mine`, sector: "MINING", city: "Solwezi", ownerId: rep.id },
  });
  await org.db.subscription.create({
    data: {
      accountId: account.id,
      productCode: "COLO",
      annualValue: n.arr,
      startDate: new Date("2025-01-01T00:00:00Z"),
    },
  });
  const deal = async (name: string, stage: "NEGOTIATE" | "CLOSED_WON", value: number) =>
    (
      await org.db.opportunity.create({
        data: {
          accountId: account.id,
          name: `${TAG} ${label} ${name}`,
          amount: value,
          weightedValue: value,
          stage,
          grade: "GOLD",
          ownerId: rep.id,
          closeDate: new Date(NOW.getTime() + (stage === "CLOSED_WON" ? -40 : 5) * DAY),
          createdAt: new Date(NOW.getTime() - 100 * DAY),
          wonAt: stage === "CLOSED_WON" ? new Date(NOW.getTime() - 40 * DAY) : null,
          lastActivityAt: new Date(NOW.getTime() - DAY),
        },
      })
    ).id;
  const deals = [await deal("open", "NEGOTIATE", n.open), await deal("won", "CLOSED_WON", n.won)];
  if (tour) {
    await org.db.engagementEvent.create({
      data: {
        accountId: account.id,
        type: "DC_TOUR",
        title: `${TAG} tour`,
        occurredAt: new Date(NOW.getTime() - 60 * DAY),
      },
    });
  }
  return { account: account.id, deals };
}

beforeAll(async () => {
  orgA = await createTestOrg(`${TAG}-a`);
  orgB = await createTestOrg(`${TAG}-b`);
  managerA = await orgA.user("manager", "MANAGER");
  adminA = await orgA.user("admin", "ADMIN");
  managerB = await orgB.user("manager", "MANAGER");
  made.a = await seed(orgA, "Alpha", A, false);
  // Only B's account attended a tour, and B calls the product something else.
  made.b = await seed(orgB, "Bravo", B, true);
  await orgB.db.product.update({
    where: { organisationId_code: { organisationId: orgB.id, code: "COLO" } },
    data: { name: `${TAG} Bravo Colo` },
  });
}, 30_000);

afterAll(async () => {
  await orgB.remove();
  await orgA.remove();
});

describe("getExecutiveDashboard across organisations", () => {
  it.each([
    ["a manager", () => managerA],
    ["an admin", () => adminA],
  ])("%s sees KPIs, forecast and top accounts of their own organisation only", async (_, who) => {
    const d = await getExecutiveDashboard(who(), NOW);
    expect(d.kpis.arr).toBe(A.arr);
    expect(d.kpis.weightedPipeline).toBe(A.open);
    expect(d.kpis.openDeals).toBe(1);
    expect(d.kpis.closedLast12Months).toEqual({ won: 1, lost: 0 });
    expect(d.topAccounts.map((a) => a.id)).toEqual([made.a.account]);
    expect(d.topAccounts[0]!.arr).toBe(A.arr);
    expect(d.forecast.reduce((n, m) => n + m.best, 0)).toBe(A.open);
    expect(d.forecast.reduce((n, m) => n + m.closed, 0)).toBe(A.won);
    expect(JSON.stringify(d)).not.toContain("Bravo");
    expect(JSON.stringify(d)).not.toContain(made.b.account);
  });

  it("the tour comparison does not count the other organisation's tours or deals", async () => {
    const { tour } = await getExecutiveDashboard(managerA, NOW);
    expect(tour.withTour).toMatchObject({ won: 0, lost: 0 });
    expect(tour.withoutTour).toMatchObject({ won: 1, lost: 0 });
  });
});

describe("getVsi and getSectorDrilldown across organisations", () => {
  it("the sector row holds the organisation's own ARR, pipeline and accounts", async () => {
    const vsi = await getVsi(managerA, NOW);
    const row = vsi.find((r) => r.sector === "MINING")!;
    expect(row).toMatchObject({ arr: A.arr, pipeline: A.open, accounts: 1, customers: 1 });
    // Nothing else exists in A, so every other sector is empty.
    expect(vsi.filter((r) => r.sector !== "MINING").every((r) => r.arr === 0 && !r.accounts)).toBe(
      true,
    );
  });

  it("the drilldown lists the organisation's own accounts, deals and product names", async () => {
    const d = await getSectorDrilldown(managerA, "MINING", NOW);
    expect(d.accounts.map((a) => a.id)).toEqual([made.a.account]);
    expect(d.accounts[0]).toMatchObject({ arr: A.arr, openDeals: 1, pipeline: A.open });
    expect(d.topDeals.map((o) => o.id)).toEqual([made.a.deals[0]]);
    expect(d.trend.at(-1)!.arr).toBe(A.arr);
    expect(d.mix.map((m) => [m.code, m.name, m.arr])).toEqual([
      ["COLO", "Colocation (rack)", A.arr],
    ]);
    expect(JSON.stringify(d)).not.toContain("Bravo");
  });
});

describe("getSalesDashboard across organisations", () => {
  it("a manager's totals, leaderboard and funnel cover their own organisation only", async () => {
    const d = await getSalesDashboard(managerA, NOW);
    expect(d.open).toMatchObject({ count: 1, total: A.open });
    expect(d.stages.find((s) => s.stage === "NEGOTIATE")).toMatchObject({
      count: 1,
      total: A.open,
    });
    expect(d.leaderboard).toHaveLength(1);
    expect(d.leaderboard[0]).toMatchObject({ won: A.won });
    expect(d.funnel[0]!.count).toBe(2);
    expect(JSON.stringify(d)).not.toContain("Bravo");
  });
});

describe("the other organisation", () => {
  it("still sees exactly its own figures", async () => {
    const d = await getExecutiveDashboard(managerB, NOW);
    expect(d.kpis.arr).toBe(B.arr);
    expect(d.kpis.weightedPipeline).toBe(B.open);
    expect(d.topAccounts.map((a) => a.id)).toEqual([made.b.account]);
    expect(d.tour.withTour).toMatchObject({ won: 1, lost: 0 });
    const drill = await getSectorDrilldown(managerB, "MINING", NOW);
    expect(drill.accounts.map((a) => a.id)).toEqual([made.b.account]);
    expect(drill.mix.map((m) => m.name)).toEqual([`${TAG} Bravo Colo`]);
    expect((await getSalesDashboard(managerB, NOW)).open).toMatchObject({
      count: 1,
      total: B.open,
    });
  });
});
