import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import type { AppError } from "@/lib/errors";
import { changeOpportunityStage } from "@/modules/pipeline/mutations";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { getCalibration } from "./queries";

// E16-07 against a real database: the score at close comes from ScoreHistory (not the rescore
// that closing writes), the figures match a SQL spot-check, only managers and admins read it,
// and another organisation's deals never count.
const TAG = `cal${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
let org: TestOrg;
let other: TestOrg;
let admin: SessionUser;
let manager: SessionUser;
let rep: SessionUser;
let outsider: SessionUser;
let accountId: string;

const RANGE = { from: "2026-01-01", to: "2026-03-31" };
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;

/** A deal scored while open, then closed through the app (stage change recorded, then rescored). */
async function closedDeal(
  i: number,
  won: boolean,
  score: number,
  grade: "GOLD" | "SILVER",
  extra: { budgetConfirmed?: boolean; closeDate?: string } = {},
) {
  const deal = await org.db.opportunity.create({
    data: {
      name: `${TAG} deal ${i}`,
      accountId,
      ownerId: rep.id,
      amount: 1_000_000,
      stage: "NEGOTIATE",
      closeDate: new Date(`${extra.closeDate ?? "2026-02-15"}T00:00:00Z`),
      budgetConfirmed: extra.budgetConfirmed ?? false,
      scoreHistory: { create: { score, grade, at: new Date("2025-12-01T00:00:00Z") } },
    },
  });
  await changeOpportunityStage(
    manager,
    deal.id,
    won ? { stage: "CLOSED_WON" } : { stage: "CLOSED_LOST", lostReason: "Timing" },
  );
  return deal.id;
}

beforeAll(async () => {
  org = await createTestOrg(TAG);
  other = await createTestOrg(`${TAG}x`);
  admin = await org.user("adm", "ADMIN");
  manager = await org.user("mgr", "MANAGER");
  rep = await org.user("rep", "REP");
  outsider = await other.user("adm", "ADMIN");
  accountId = (
    await org.db.account.create({
      data: { name: `${TAG} Kafue Foods`, sector: "RETAIL", ownerId: rep.id },
    })
  ).id;
  // 20 Gold deals at 60: 15 won (5 of them with budget confirmed), 5 lost.
  for (let i = 0; i < 20; i++) {
    await closedDeal(i, i < 15, 60, "GOLD", { budgetConfirmed: i < 5 });
  }
  // 3 Silver deals at 40, 1 won: too few to judge.
  for (let i = 20; i < 23; i++) await closedDeal(i, i === 20, 40, "SILVER");
  // Outside the range: never counted.
  await closedDeal(99, true, 60, "GOLD", { closeDate: "2025-06-01" });
}, 120_000);

afterAll(async () => {
  await org.remove();
  await other.remove();
});

describe("score calibration", () => {
  it("uses the score stored before the close, not the rescore closing wrote", async () => {
    const v = await getCalibration(manager, RANGE);
    expect(v.closed).toBe(23);
    expect(v.unscored).toBe(0);
    const gold = v.grades.find((g) => g.label === "Gold")!;
    expect(gold).toMatchObject({ closed: 20, won: 15, winRate: 0.75, implied: 0.6, tooFew: false });
    expect(v.grades.find((g) => g.label === "Silver")).toMatchObject({ closed: 3, tooFew: true });
    expect(v.grades.find((g) => g.label === "Platinum")).toMatchObject({ closed: 0 });
    expect(v.bands.find((b) => b.label === "60 to 79")).toMatchObject({ closed: 20, won: 15 });
    const budget = v.factors.find((f) => f.key === "budget")!;
    expect(budget.with).toMatchObject({ closed: 5, won: 5, tooFew: true });
    expect(budget.without).toMatchObject({ closed: 18, won: 11 });
  });

  it("matches a SQL spot-check over the same rows", async () => {
    const rows = await org.db.$queryRaw<{ grade: string; closed: bigint; won: bigint }[]>`
      SELECT sh.grade::text AS grade, count(*) AS closed,
             count(*) FILTER (WHERE o.stage = 'CLOSED_WON') AS won
      FROM "Opportunity" o
      JOIN LATERAL (
        SELECT s.grade FROM "ScoreHistory" s
        WHERE s."opportunityId" = o.id
          AND s.at < (SELECT max(c.at) FROM "StageChange" c
                      WHERE c."opportunityId" = o.id AND c."toStage" = o.stage)
        ORDER BY s.at DESC LIMIT 1
      ) sh ON true
      WHERE o."organisationId" = ${org.id}
        AND o.stage IN ('CLOSED_WON', 'CLOSED_LOST')
        AND o."closeDate" BETWEEN '2026-01-01' AND '2026-03-31T23:59:59.999Z'
      GROUP BY sh.grade`;
    const v = await getCalibration(admin, RANGE);
    for (const r of rows) {
      const label = r.grade.charAt(0) + r.grade.slice(1).toLowerCase();
      const mine = v.grades.find((g) => g.label === label)!;
      expect({ closed: mine.closed, won: mine.won }).toEqual({
        closed: Number(r.closed),
        won: Number(r.won),
      });
    }
    expect(rows.reduce((s, r) => s + Number(r.closed), 0)).toBe(v.closed);
  });

  it("a range with nothing closed is empty", async () => {
    const v = await getCalibration(manager, { from: "2027-01-01", to: "2027-01-31" });
    expect(v.closed).toBe(0);
    expect(v.grades.every((g) => g.closed === 0 && g.tooFew)).toBe(true);
  });

  it("only managers and admins read it", async () => {
    expect((await caught(getCalibration(rep, RANGE))).code).toBe("FORBIDDEN");
  });
});

describe("isolation", () => {
  it("another organisation sees none of these deals", async () => {
    const v = await getCalibration(outsider, RANGE);
    expect(v.closed).toBe(0);
  });
});
