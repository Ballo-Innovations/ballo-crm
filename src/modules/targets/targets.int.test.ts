import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db as platformDb } from "@/lib/db";
import type { AppError } from "@/lib/errors";
import { getSalesDashboard } from "@/modules/dashboards/queries";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { setTarget } from "./mutations";
import { getTargets } from "./queries";

// E17-03: managers and admins set targets per rep and period; the Forecast page shows target,
// closed, commit, best case, gap, coverage and status; a rep sees their own; changes audited.
const TAG = `tg${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const NOW = new Date("2031-02-10T09:00:00Z"); // Q1 2031
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;
let org: TestOrg;
let manager: SessionUser;
let rep: SessionUser;
let mate: SessionUser;

beforeAll(async () => {
  org = await createTestOrg(TAG);
  manager = await org.user("mgr", "MANAGER");
  rep = await org.user("rep", "REP");
  mate = await org.user("mate", "REP");
  const account = await org.db.account.create({
    data: { name: `${TAG} Kafue Foods`, sector: "RETAIL", ownerId: rep.id },
  });
  const deal = (ownerId: string, o: Record<string, unknown>) =>
    org.db.opportunity.create({
      data: {
        accountId: account.id,
        name: `${TAG} deal`,
        ownerId,
        amount: 0,
        closeDate: new Date("2031-02-20"),
        ...o,
      },
    });
  await deal(rep.id, { stage: "CLOSED_WON", amount: 400_000_00, wonAt: new Date("2031-02-01") });
  await deal(rep.id, {
    stage: "NEGOTIATE",
    grade: "GOLD",
    amount: 500_000_00,
    weightedValue: 300_000_00,
  });
  await deal(rep.id, {
    stage: "DISCOVER",
    grade: "SILVER",
    amount: 400_000_00,
    weightedValue: 200_000_00,
  });
  // Next quarter: not in Q1's figures.
  await deal(rep.id, { stage: "CLOSED_WON", amount: 9_000_00, closeDate: new Date("2031-04-02") });
  await deal(mate.id, { stage: "CLOSED_WON", amount: 100_000_00 });
});

afterAll(async () => {
  await org?.remove();
});

describe("setTarget", () => {
  it("a manager sets, changes and clears a rep's target, each audited", async () => {
    await setTarget(manager, { userId: rep.id, period: "2031-Q1", amount: "1,000,000" });
    await setTarget(manager, { userId: rep.id, period: "2031-Q1", amount: "K 800000" });
    const rows = await org.db.target.findMany({ where: { userId: rep.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      amount: BigInt(800_000_00),
      periodStart: new Date("2031-01-01T00:00:00Z"),
      periodEnd: new Date("2031-04-01T00:00:00Z"),
    });
    const audit = await platformDb.auditLog.findMany({
      where: { organisationId: org.id, entity: "Target", entityId: `${rep.id}:2031-Q1` },
      orderBy: { at: "asc" },
    });
    expect(audit.map((a) => a.action)).toEqual(["CREATE", "UPDATE"]);
    expect(audit[1]!.before).toMatchObject({ amount: 1_000_000_00 });

    await setTarget(manager, { userId: mate.id, period: "2031-Q1", amount: "50000" });
    await setTarget(manager, { userId: mate.id, period: "2031-Q1", amount: "" });
    expect(await org.db.target.count({ where: { userId: mate.id } })).toBe(0);
  });

  it("a rep cannot set a target, and nonsense amounts and periods are refused", async () => {
    expect(
      (await caught(setTarget(rep, { userId: rep.id, period: "2031-Q1", amount: "1" }))).code,
    ).toBe("FORBIDDEN");
    const bad = await caught(
      setTarget(manager, { userId: rep.id, period: "2031-Q1", amount: "-5" }),
    );
    expect(bad.fields?.amount).toBe("Enter the target, like 250000.");
    expect(
      (await caught(setTarget(manager, { userId: rep.id, period: "2031-Q9", amount: "5" }))).code,
    ).toBe("VALIDATION");
    expect(
      (await caught(setTarget(manager, { userId: "nobody", period: "2031-Q1", amount: "5" }))).code,
    ).toBe("VALIDATION");
  });
});

describe("getTargets", () => {
  it("per rep and in total, the figures equal sums straight from the database", async () => {
    const view = await getTargets(manager, "2031-Q1", NOW);
    expect(view.period.key).toBe("2031-Q1");
    expect(view.canSet).toBe(true);
    const mine = view.rows.find((r) => r.userId === rep.id)!;
    // Spot-check against the database: won amount closing in Q1 for the rep.
    const spot = await org.db.opportunity.aggregate({
      where: {
        ownerId: rep.id,
        stage: "CLOSED_WON",
        closeDate: { gte: new Date("2031-01-01T00:00:00Z"), lt: new Date("2031-04-01T00:00:00Z") },
      },
      _sum: { amount: true },
    });
    expect(mine.closed).toBe(spot._sum.amount);
    expect(mine).toMatchObject({
      target: 800_000_00,
      closed: 400_000_00,
      attainment: 0.5,
      commit: 300_000_00,
      best: 500_000_00,
      gap: 400_000_00,
      coverage: 1.25,
      // 400k + 300k commit is under 800k; 400k + 500k best case reaches it.
      status: "AT_RISK",
    });
    const theirs = view.rows.find((r) => r.userId === mate.id)!;
    expect(theirs).toMatchObject({ target: null, status: "NO_TARGET", closed: 100_000_00 });
    expect(view.total).toMatchObject({ target: 800_000_00, closed: 500_000_00 });
    // The manager (no deals, no target) is listed as a seller too.
    expect(view.rows.map((r) => r.userId).sort()).toEqual([manager.id, rep.id, mate.id].sort());
  });

  it("a rep sees only their own row and cannot set targets", async () => {
    const view = await getTargets(rep, "2031-Q1", NOW);
    expect(view.canSet).toBe(false);
    expect(view.rows.map((r) => r.userId)).toEqual([rep.id]);
  });

  it("a period with no target says so instead of zero", async () => {
    const view = await getTargets(manager, "2031-03", NOW);
    expect(view.rows.find((r) => r.userId === rep.id)).toMatchObject({
      target: null,
      status: "NO_TARGET",
    });
    expect(view.total.target).toBeNull();
  });

  it("the leaderboard shows this quarter's closed value against the quarter target", async () => {
    const d = await getSalesDashboard(manager, NOW);
    expect(d.quarterTargets?.label).toBe("Q1 2031");
    expect(d.quarterTargets?.byOwner[rep.id]).toEqual({
      closed: 400_000_00,
      target: 800_000_00,
      attainment: 0.5,
    });
    expect(d.quarterTargets?.byOwner[mate.id]).toMatchObject({ target: null, attainment: null });
  });
});
