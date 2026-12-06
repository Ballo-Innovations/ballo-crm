import { Grade } from "@prisma/client";
import { describe, expect, it } from "vitest";

import {
  DEFAULT_RATE,
  GRADES,
  HISTORY_MIN_DEALS,
  MONTHS_SHOWN,
  PRESET_RULES,
  type PlanDeal,
  type ScenarioInput,
  baseRates,
  fewestDealsToCloseGap,
  presetAssumptions,
  projectScenario,
  scenarioSentence,
  slippedClose,
} from "./service";

// Rules come from the Forecast C2 scenario planner brief, not from the code.
const D = (s: string) => Date.parse(`${s}T00:00:00Z`);
const Q_START = D("2027-01-01");
const Q_END = D("2027-04-01");
const HISTORY = {
  [Grade.PLATINUM]: 72,
  [Grade.GOLD]: 55,
  [Grade.SILVER]: 30,
  [Grade.BRONZE]: 12,
};
const deal = (id: string, grade: Grade, amount: number, close: string): PlanDeal => ({
  id,
  name: `${id} deal`,
  account: `${id} Ltd`,
  grade,
  stage: "Negotiate",
  amount,
  closeAt: D(close),
});
const input = (o: Partial<ScenarioInput> = {}): ScenarioInput => ({
  quarterStart: Q_START,
  quarterEnd: Q_END,
  target: 1000,
  won: [],
  deals: [],
  assumptions: { rates: { ...HISTORY }, slipWeeks: 0 },
  modes: {},
  ...o,
});

describe("baseRates: the historic win rate by grade, or the grade's default", () => {
  it("uses the history when enough deals closed at that grade", () => {
    const r = baseRates({
      [Grade.PLATINUM]: { won: 18, closed: 25 },
      [Grade.GOLD]: { won: 11, closed: 20 },
      [Grade.SILVER]: { won: 3, closed: HISTORY_MIN_DEALS },
      [Grade.BRONZE]: { won: 1, closed: 8 },
    });
    expect(r[Grade.PLATINUM]).toEqual({ rate: 72, fromHistory: true });
    expect(r[Grade.GOLD]).toEqual({ rate: 55, fromHistory: true });
    expect(r[Grade.SILVER]).toEqual({ rate: 60, fromHistory: true });
    expect(r[Grade.BRONZE]).toEqual({ rate: 13, fromHistory: true });
  });

  it("falls back to the grade's default with too few or no closed deals, or no history at all", () => {
    const r = baseRates({ [Grade.GOLD]: { won: 1, closed: HISTORY_MIN_DEALS - 1 } });
    for (const g of GRADES) expect(r[g]).toEqual({ rate: DEFAULT_RATE[g], fromHistory: false });
    expect(baseRates(null)[Grade.PLATINUM]).toEqual({
      rate: DEFAULT_RATE[Grade.PLATINUM],
      fromHistory: false,
    });
  });

  it("orders the defaults Platinum above Gold above Silver above Bronze", () => {
    expect(DEFAULT_RATE[Grade.PLATINUM]).toBeGreaterThan(DEFAULT_RATE[Grade.GOLD]);
    expect(DEFAULT_RATE[Grade.GOLD]).toBeGreaterThan(DEFAULT_RATE[Grade.SILVER]);
    expect(DEFAULT_RATE[Grade.SILVER]).toBeGreaterThan(DEFAULT_RATE[Grade.BRONZE]);
  });
});

describe("presetAssumptions", () => {
  it("Expected is the history with no slip", () => {
    expect(presetAssumptions("EXPECTED", HISTORY)).toEqual({ rates: HISTORY, slipWeeks: 0 });
  });

  it("Cautious and Stretch move each grade by the documented offsets and slip", () => {
    expect(presetAssumptions("CAUTIOUS", HISTORY)).toEqual({
      rates: { PLATINUM: 60, GOLD: 40, SILVER: 18, BRONZE: 5 },
      slipWeeks: PRESET_RULES.CAUTIOUS.slipWeeks,
    });
    expect(PRESET_RULES.CAUTIOUS.slipWeeks).toBe(3);
    expect(presetAssumptions("STRETCH", HISTORY)).toEqual({
      rates: { PLATINUM: 85, GOLD: 70, SILVER: 45, BRONZE: 25 },
      slipWeeks: 0,
    });
  });

  it("keeps every rate between 0 and 100", () => {
    const low = presetAssumptions("CAUTIOUS", { PLATINUM: 5, GOLD: 3, SILVER: 2, BRONZE: 1 });
    for (const g of GRADES) expect(low.rates[g]).toBeGreaterThanOrEqual(0);
    const high = presetAssumptions("STRETCH", { PLATINUM: 95, GOLD: 95, SILVER: 95, BRONZE: 95 });
    for (const g of GRADES) expect(high.rates[g]).toBeLessThanOrEqual(100);
  });
});

describe("slippedClose", () => {
  it("moves the close date by whole weeks", () => {
    expect(slippedClose(D("2027-03-20"), 0)).toBe(D("2027-03-20"));
    expect(slippedClose(D("2027-03-20"), 2)).toBe(D("2027-04-03"));
  });
});

describe("projectScenario", () => {
  it("projects closed won plus each open deal at its grade's win rate", () => {
    const r = projectScenario(
      input({
        won: [{ at: D("2027-01-05"), amount: 200 }],
        deals: [
          deal("a", Grade.GOLD, 1000, "2027-02-10"),
          deal("b", Grade.BRONZE, 500, "2027-03-01"),
        ],
      }),
    );
    expect(r.won).toBe(200);
    expect(r.projected).toBe(200 + 550 + 60);
    expect(r.gap).toBe(1000 - 810);
    expect(r.attainment).toBeCloseTo(0.81);
  });

  it("Count it adds full value, Exclude adds nothing", () => {
    const r = projectScenario(
      input({
        deals: [
          deal("a", Grade.GOLD, 1000, "2027-02-10"),
          deal("b", Grade.SILVER, 500, "2027-03-01"),
        ],
        modes: { a: "count", b: "exclude" },
      }),
    );
    expect(r.projected).toBe(1000);
    expect(r.gap).toBe(0);
    expect(r.over).toBe(0);
  });

  it("reports how far over the target the plan lands", () => {
    const r = projectScenario(
      input({ deals: [deal("a", Grade.GOLD, 3000, "2027-02-10")], modes: { a: "count" } }),
    );
    expect(r.gap).toBe(0);
    expect(r.over).toBe(2000);
  });

  it("a slip that pushes a deal past the quarter end takes it out of the quarter", () => {
    const deals = [
      deal("a", Grade.GOLD, 1000, "2027-03-20"),
      deal("b", Grade.GOLD, 1000, "2027-02-01"),
    ];
    const none = projectScenario(input({ deals }));
    expect(none.inQuarter).toBe(2);
    const slip = projectScenario(input({ deals, assumptions: { rates: HISTORY, slipWeeks: 2 } }));
    expect(slip.inQuarter).toBe(1);
    expect(slip.projected).toBe(550);
    expect(slip.rows.find((r) => r.id === "a")).toMatchObject({
      inQuarter: false,
      closeAt: D("2027-04-03"),
    });
  });

  it("Likely is Gold and Platinum deals in the quarter at the win rate (full value when counted)", () => {
    const r = projectScenario(
      input({
        deals: [
          deal("p", Grade.PLATINUM, 1000, "2027-01-10"),
          deal("g", Grade.GOLD, 1000, "2027-02-10"),
          deal("s", Grade.SILVER, 1000, "2027-02-10"),
          deal("x", Grade.GOLD, 1000, "2027-02-11"),
          deal("late", Grade.GOLD, 1000, "2027-05-11"),
        ],
        modes: { g: "count", x: "exclude" },
      }),
    );
    expect(r.likely).toBe(720 + 1000);
  });

  it("Possible is the full value of every open deal in the quarter that is not excluded", () => {
    const r = projectScenario(
      input({
        deals: [
          deal("a", Grade.BRONZE, 400, "2027-01-10"),
          deal("b", Grade.GOLD, 600, "2027-03-10"),
          deal("x", Grade.GOLD, 900, "2027-03-11"),
          deal("late", Grade.GOLD, 1000, "2027-04-02"),
        ],
        modes: { x: "exclude" },
      }),
    );
    expect(r.possible).toBe(1000);
  });

  it("with no target there is no gap, overage or attainment", () => {
    const r = projectScenario(
      input({ target: null, deals: [deal("a", Grade.GOLD, 100, "2027-01-10")] }),
    );
    expect(r.gap).toBeNull();
    expect(r.over).toBeNull();
    expect(r.attainment).toBeNull();
    expect(r.closers).toEqual([]);
  });

  it("buckets the projection by month from the quarter start, six months, with won deals", () => {
    const r = projectScenario(
      input({
        won: [{ at: D("2027-01-05"), amount: 100 }],
        deals: [
          deal("a", Grade.GOLD, 1000, "2027-01-20"),
          deal("b", Grade.GOLD, 1000, "2027-03-29"),
          deal("c", Grade.GOLD, 1000, "2027-06-30"),
          deal("far", Grade.GOLD, 1000, "2027-07-01"),
        ],
        assumptions: { rates: HISTORY, slipWeeks: 1 },
      }),
    );
    expect(MONTHS_SHOWN).toBe(6);
    expect(r.months.map((m) => m.start)).toEqual([
      D("2027-01-01"),
      D("2027-02-01"),
      D("2027-03-01"),
      D("2027-04-01"),
      D("2027-05-01"),
      D("2027-06-01"),
    ]);
    expect(r.months.map((m) => m.inQuarter)).toEqual([true, true, true, false, false, false]);
    // a: 27 Jan; b slips to 5 Apr; c slips to 7 Jul, out of the window.
    expect(r.months.map((m) => m.value)).toEqual([100 + 550, 0, 0, 550, 0, 0]);
  });

  it("the monthly target is a third of the quarter's", () => {
    expect(projectScenario(input({ target: 900 })).monthTarget).toBe(300);
    expect(projectScenario(input({ target: null })).monthTarget).toBeNull();
  });

  it("names the fewest leave-to-chance deals that close the gap", () => {
    const r = projectScenario(
      input({
        target: 2000,
        deals: [
          deal("a", Grade.BRONZE, 900, "2027-01-10"),
          deal("b", Grade.BRONZE, 300, "2027-02-10"),
          deal("c", Grade.BRONZE, 2500, "2027-04-10"),
        ],
      }),
    );
    // projected 108 + 36 = 144, gap 1856: both in-quarter deals still fall short.
    expect(r.unreachable).toBe(true);
  });
});

describe("fewestDealsToCloseGap", () => {
  const pool = [
    { id: "a", amount: 2400 },
    { id: "b", amount: 1800 },
    { id: "c", amount: 900 },
    { id: "d", amount: 700 },
    { id: "e", amount: 400 },
  ];
  it("nothing when there is no gap", () => {
    expect(fewestDealsToCloseGap(pool, 0)).toEqual({ deals: [], unreachable: false });
  });

  it("one deal when one covers it, the smallest that does", () => {
    expect(fewestDealsToCloseGap(pool, 837).deals.map((d) => d.id)).toEqual(["c"]);
    expect(fewestDealsToCloseGap(pool, 700).deals.map((d) => d.id)).toEqual(["d"]);
  });

  it("the fewest deals, the last one as small as still covers", () => {
    // 2400 alone is short of 3000; 2400 + 700 covers it with two deals.
    expect(fewestDealsToCloseGap(pool, 3000).deals.map((d) => d.id)).toEqual(["a", "d"]);
  });

  it("unreachable when every deal together falls short", () => {
    const r = fewestDealsToCloseGap(pool, 10_000);
    expect(r.unreachable).toBe(true);
    expect(r.deals).toEqual([]);
  });
});

describe("scenarioSentence", () => {
  const money = (n: number) => `K${n}`;
  it("short, with the deals that close the gap", () => {
    expect(
      scenarioSentence(
        {
          preset: "Expected",
          projected: 5700,
          gap: 837,
          over: 0,
          unreachable: false,
          closers: ["Kafue Logistics"],
        },
        money,
      ),
    ).toBe("On the Expected plan you land K5700, K837 short; winning Kafue Logistics closes it.");
    expect(
      scenarioSentence(
        {
          preset: "Cautious",
          projected: 1,
          gap: 9,
          over: 0,
          unreachable: false,
          closers: ["A", "B", "C"],
        },
        money,
      ),
    ).toBe("On the Cautious plan you land K1, K9 short; winning A, B and C closes it.");
  });

  it("over target, unreachable, and no target", () => {
    expect(
      scenarioSentence(
        { preset: "Stretch", projected: 7, gap: 0, over: 2, unreachable: false, closers: [] },
        money,
      ),
    ).toBe("On the Stretch plan you land K7, K2 over target.");
    expect(
      scenarioSentence(
        { preset: "Custom", projected: 7, gap: 5, over: 0, unreachable: true, closers: [] },
        money,
      ),
    ).toBe(
      "On the Custom plan you land K7, K5 short; even winning every open deal does not close it.",
    );
    expect(
      scenarioSentence(
        {
          preset: "Expected",
          projected: 7,
          gap: null,
          over: null,
          unreachable: false,
          closers: [],
        },
        money,
      ),
    ).toBe("On the Expected plan you land K7. No target is set for this quarter.");
  });
});
