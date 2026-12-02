import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { ensureCatalogue } from "@/test/catalogue";

import { getExecutiveDashboard } from "./queries";

// E6-01: the executive KPIs equal a SQL spot-check on the database (TC-50), commit is never
// above best case (TC-53), and only the roles in the permission matrix may read it.
const TAG = `ex${Date.now().toString(36)}`;
const NOW = new Date();
const DAY = 86_400_000;
let manager: SessionUser;
let rep: SessionUser;
let accountId = "";

beforeAll(async () => {
  await ensureCatalogue();
  const mk = async (suffix: string, role: "MANAGER" | "REP") => {
    const u = await db.user.create({
      data: { email: `${TAG}-${suffix}@test.local`, name: TAG, password: "x", role },
    });
    return { id: u.id, email: u.email, name: u.name, role: u.role, teamId: u.teamId };
  };
  manager = await mk("manager", "MANAGER");
  rep = await mk("rep", "REP");
  accountId = (
    await db.account.create({ data: { name: `${TAG} Co`, sector: "MINING", ownerId: rep.id } })
  ).id;
  await db.subscription.createMany({
    data: [
      { accountId, productCode: "COLO", annualValue: 150_000_00, startDate: NOW },
      { accountId, productCode: "FIB", annualValue: 180_000_00, startDate: NOW, active: false },
    ],
  });
  const deal = (
    name: string,
    stage: "NEGOTIATE" | "QUALIFY" | "CLOSED_WON" | "CLOSED_LOST",
    grade: "GOLD" | "BRONZE",
    weightedValue: number,
    closeIn: number,
  ) =>
    db.opportunity.create({
      data: {
        accountId,
        name: `${TAG} ${name}`,
        amount: weightedValue * 2,
        weightedValue,
        stage,
        grade,
        ownerId: rep.id,
        closeDate: new Date(NOW.getTime() + closeIn * DAY),
        createdAt: new Date(NOW.getTime() - 100 * DAY),
        wonAt: stage === "CLOSED_WON" ? new Date(NOW.getTime() + closeIn * DAY) : null,
      },
    });
  await deal("gold", "NEGOTIATE", "GOLD", 300_000_00, 5);
  await deal("bronze", "QUALIFY", "BRONZE", 40_000_00, 5);
  await deal("won", "CLOSED_WON", "GOLD", 500_000_00, -40);
  await deal("lost", "CLOSED_LOST", "BRONZE", 100_000_00, -20);
});

afterAll(async () => {
  await db.engagementEvent.deleteMany({ where: { accountId } });
  await db.opportunity.deleteMany({ where: { accountId } });
  await db.account.deleteMany({ where: { id: accountId } });
  await db.user.deleteMany({ where: { id: { in: [manager.id, rep.id] } } });
});

const sql = async (query: string): Promise<number> => {
  const rows = await db.$queryRawUnsafe<{ v: bigint | number | null }[]>(query);
  return Number(rows[0]?.v ?? 0);
};

describe("getExecutiveDashboard", () => {
  it("total ARR and weighted pipeline equal sums computed by SQL (TC-50)", async () => {
    const { kpis } = await getExecutiveDashboard(manager, NOW);
    expect(kpis.arr).toBe(
      await sql('SELECT SUM("annualValue") AS v FROM "Subscription" WHERE active = true'),
    );
    expect(kpis.weightedPipeline).toBe(
      await sql(
        `SELECT SUM("weightedValue") AS v FROM "Opportunity" WHERE stage NOT IN ('CLOSED_WON', 'CLOSED_LOST')`,
      ),
    );
    expect(kpis.openDeals).toBe(
      await sql(
        `SELECT COUNT(*) AS v FROM "Opportunity" WHERE stage NOT IN ('CLOSED_WON', 'CLOSED_LOST')`,
      ),
    );
    // This test's own rows are in those sums: the inactive subscription is not.
    expect(kpis.arr).toBeGreaterThanOrEqual(150_000_00);
    expect(kpis.weightedPipeline).toBeGreaterThanOrEqual(340_000_00);
  });

  it("win rate equals the SQL count of won over closed in the last 12 months", async () => {
    const { kpis } = await getExecutiveDashboard(manager, NOW);
    const won = await sql(
      `SELECT COUNT(*) AS v FROM "Opportunity" WHERE stage = 'CLOSED_WON' AND "closeDate" >= NOW() - INTERVAL '12 months' AND "closeDate" <= NOW()`,
    );
    const lost = await sql(
      `SELECT COUNT(*) AS v FROM "Opportunity" WHERE stage = 'CLOSED_LOST' AND "closeDate" >= NOW() - INTERVAL '12 months' AND "closeDate" <= NOW()`,
    );
    expect(kpis.closedLast12Months).toEqual({ won, lost });
    expect(kpis.winRate).toBeCloseTo(won / (won + lost), 10);
    expect(kpis.avgCycleDays).not.toBeNull();
  });

  it("the forecast puts this test's deals in their months, and commit never exceeds best (TC-53)", async () => {
    const { forecast, kpis } = await getExecutiveDashboard(manager, NOW);
    expect(forecast).toHaveLength(12);
    for (const m of forecast) expect(m.commit).toBeLessThanOrEqual(m.best);
    expect(kpis.quarter.commit).toBeLessThanOrEqual(kpis.quarter.best);
    const total = (k: "closed" | "commit" | "best") => forecast.reduce((n, m) => n + m[k], 0);
    expect(total("commit")).toBeGreaterThanOrEqual(300_000_00);
    expect(total("best")).toBeGreaterThanOrEqual(340_000_00);
    expect(total("closed")).toBeGreaterThanOrEqual(1_000_000_00);
  });

  it("is refused for a sales rep (permission matrix: Dashboards: executive)", async () => {
    let err: unknown;
    try {
      await getExecutiveDashboard(rep, NOW);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).code).toBe("FORBIDDEN");
  });

  // E6-04
  it("top accounts are the ten biggest by ARR, each equal to its SQL sum, with a deal grade", async () => {
    const { topAccounts } = await getExecutiveDashboard(manager, NOW);
    expect(topAccounts.length).toBeLessThanOrEqual(10);
    expect(topAccounts.map((a) => a.rank)).toEqual(topAccounts.map((_, i) => i + 1));
    const arrs = topAccounts.map((a) => a.arr);
    expect(arrs).toEqual([...arrs].sort((x, y) => y - x));
    for (const a of topAccounts.slice(0, 3)) {
      expect(a.arr).toBe(
        await sql(
          `SELECT SUM("annualValue") AS v FROM "Subscription" WHERE active = true AND "startDate" <= NOW() AND "accountId" = '${a.id}'`,
        ),
      );
    }
    const top = await sql(
      `SELECT MAX(t.v) AS v FROM (SELECT SUM("annualValue") AS v FROM "Subscription" WHERE active = true AND "startDate" <= NOW() GROUP BY "accountId") t`,
    );
    expect(topAccounts[0]!.arr).toBe(top);
  });

  it("the tour comparison equals SQL counts of won and lost deals by tour attendance", async () => {
    await db.engagementEvent.create({
      data: { accountId, type: "DC_TOUR", title: `${TAG} tour` },
    });
    const { tour } = await getExecutiveDashboard(manager, new Date());
    const count = (stage: string, toured: boolean) =>
      sql(
        `SELECT COUNT(*) AS v FROM "Opportunity" o WHERE o.stage = '${stage}' AND ${toured ? "" : "NOT "}EXISTS (SELECT 1 FROM "EngagementEvent" e WHERE e."accountId" = o."accountId" AND e.type = 'DC_TOUR' AND e."occurredAt" <= NOW())`,
      );
    expect(tour.withTour).toMatchObject({
      won: await count("CLOSED_WON", true),
      lost: await count("CLOSED_LOST", true),
    });
    expect(tour.withoutTour).toMatchObject({
      won: await count("CLOSED_WON", false),
      lost: await count("CLOSED_LOST", false),
    });
    // This test's account toured and has one won and one lost deal.
    expect(tour.withTour.won).toBeGreaterThanOrEqual(1);
    expect(tour.withTour.lost).toBeGreaterThanOrEqual(1);
    expect(tour.withTour.rate).toBeCloseTo(
      tour.withTour.won / (tour.withTour.won + tour.withTour.lost),
      10,
    );
  });
});
