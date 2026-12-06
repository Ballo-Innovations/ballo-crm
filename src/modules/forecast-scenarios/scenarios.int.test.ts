import { Grade } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { setTarget } from "@/modules/targets/mutations";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { getScenarioData } from "./queries";
import { DEFAULT_RATE } from "./service";

// Forecast C2: the planner reads this quarter's target, won and open deals (six months from the
// quarter start); a manager plans the company, a rep their own deals.
const TAG = `fs${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const NOW = new Date("2031-02-10T09:00:00Z"); // Q1 2031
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
  await deal(rep.id, {
    stage: "CLOSED_WON",
    amount: 400_000_00,
    closeDate: new Date("2031-01-20"),
    wonAt: new Date("2031-01-20"),
  });
  await deal(rep.id, {
    name: `${TAG} fibre`,
    stage: "NEGOTIATE",
    grade: Grade.GOLD,
    amount: 500_000_00,
    closeDate: new Date("2031-03-20"),
  });
  await deal(rep.id, { stage: "PROPOSE", amount: 100_00, closeDate: new Date("2031-05-02") });
  // Outside the six months and before the quarter: not in the plan.
  await deal(rep.id, { stage: "PROPOSE", amount: 1_00, closeDate: new Date("2031-07-02") });
  await deal(rep.id, { stage: "PROPOSE", amount: 1_00, closeDate: new Date("2030-12-20") });
  await deal(mate.id, { stage: "DISCOVER", amount: 200_000_00, closeDate: new Date("2031-02-25") });
  await setTarget(manager, { userId: rep.id, period: "2031-Q1", amount: "1,000,000" });
  await setTarget(manager, { userId: mate.id, period: "2031-Q1", amount: "500,000" });
});

afterAll(async () => {
  await org?.remove();
});

describe("getScenarioData", () => {
  it("a manager plans the company against the sum of the targets", async () => {
    const d = await getScenarioData(manager, NOW);
    expect(d.quarter).toMatchObject({ key: "2031-Q1", start: Date.parse("2031-01-01T00:00:00Z") });
    expect(d.scope).toBe("company");
    expect(d.target).toBe(1_500_000_00);
    expect(d.won).toEqual([{ at: Date.parse("2031-01-20T00:00:00Z"), amount: 400_000_00 }]);
    expect(d.deals.map((x) => x.amount).sort((a, b) => a - b)).toEqual([
      100_00, 200_000_00, 500_000_00,
    ]);
    expect(d.deals.find((x) => x.amount === 500_000_00)).toMatchObject({
      name: `${TAG} fibre`,
      account: `${TAG} Kafue Foods`,
      grade: Grade.GOLD,
      stage: "Negotiate",
    });
    // No closed history in the last 12 months: each grade starts at its default.
    expect(d.base[Grade.GOLD]).toEqual({ rate: DEFAULT_RATE[Grade.GOLD], fromHistory: false });
  });

  it("a rep plans their own deals against their own target", async () => {
    const d = await getScenarioData(rep, NOW);
    expect(d.scope).toBe("own");
    expect(d.target).toBe(1_000_000_00);
    expect(d.deals.map((x) => x.amount).sort((a, b) => a - b)).toEqual([100_00, 500_000_00]);
  });
});
