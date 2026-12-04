import type { StageKey as Stage } from "@/modules/pipeline/types";
import { describe, expect, it } from "vitest";

import {
  buildFunnel,
  dealToWon,
  drillDown,
  firstTouch,
  formatDays,
  formatHours,
  furthestStep,
  leadToDeal,
  lostReasons,
  median,
  movesOf,
  reasonOf,
  stageConversion,
  stageDays,
  timeInStage,
} from "./service";
import type { FunnelDeal, FunnelLead, FunnelMove } from "./types";

const OPEN: Stage[] = ["QUALIFY", "DISCOVER", "PROPOSE", "NEGOTIATE"];
const D = (n: number) => new Date(Date.UTC(2031, 0, 1) + n * 86_400_000);
const NOW = D(100);
const label = (s: Stage) => s.toLowerCase();

const path = (...steps: [Stage, number][]): FunnelMove[] =>
  steps.map(([toStage, day], i) => ({
    fromStage: i ? steps[i - 1]![0] : null,
    toStage,
    at: D(day),
  }));

function deal(id: string, stage: Stage, history: FunnelMove[], extra: Partial<FunnelDeal> = {}) {
  return {
    id,
    name: id,
    account: `${id} Ltd`,
    owner: "Mutale",
    amount: 100,
    stage,
    createdAt: history[0]?.at ?? D(0),
    lostReason: null,
    history,
    ...extra,
  } satisfies FunnelDeal;
}

// A won deal through every stage; one that went back from Propose to Discover and is open
// there; one lost at Discover; one created at Discover (skipping Qualify) and still there.
const won = deal(
  "won",
  "CLOSED_WON",
  path(["QUALIFY", 0], ["DISCOVER", 10], ["PROPOSE", 20], ["NEGOTIATE", 30], ["CLOSED_WON", 40]),
);
const back = deal(
  "back",
  "DISCOVER",
  path(["QUALIFY", 0], ["DISCOVER", 4], ["PROPOSE", 10], ["DISCOVER", 16]),
);
const lost = deal(
  "lost",
  "CLOSED_LOST",
  path(["QUALIFY", 0], ["DISCOVER", 2], ["CLOSED_LOST", 8]),
  {
    lostReason: "Price: cheaper elsewhere",
    amount: 300,
  },
);
const skip = deal("skip", "DISCOVER", path(["DISCOVER", 90]));
const DEALS = [won, back, lost, skip];

describe("median", () => {
  it("is the middle value, the mean of the two middles, or null", () => {
    expect(median([])).toBeNull();
    expect(median([5, 1, 3])).toBe(3);
    expect(median([4, 1, 3, 2])).toBe(2.5);
  });
});

describe("history", () => {
  it("a deal with no history is taken to have been created at its stage", () => {
    const old = deal("old", "PROPOSE", [], { createdAt: D(3) });
    expect(movesOf(old)).toEqual([{ fromStage: null, toStage: "PROPOSE", at: D(3) }]);
  });

  it("moves are put in time order", () => {
    const d = deal("x", "DISCOVER", [path(["DISCOVER", 5])[0]!, path(["QUALIFY", 1])[0]!]);
    expect(movesOf(d).map((m) => m.toStage)).toEqual(["QUALIFY", "DISCOVER"]);
  });

  it("how far a deal got: the furthest stage, even after moving back; won passes all", () => {
    expect(furthestStep(movesOf(back), OPEN)).toBe(2);
    expect(furthestStep(movesOf(won), OPEN)).toBe(4);
    expect(furthestStep(movesOf(lost), OPEN)).toBe(1);
    expect(furthestStep([{ fromStage: null, toStage: "CLOSED_LOST", at: D(0) }], OPEN)).toBe(-1);
  });
});

describe("stage to stage conversion", () => {
  it("counts each deal once at every stage it passed, with the share kept", () => {
    const steps = stageConversion(DEALS, OPEN);
    expect(steps.map((s) => [s.stage, s.reached])).toEqual([
      ["QUALIFY", 4],
      ["DISCOVER", 4],
      ["PROPOSE", 2],
      ["NEGOTIATE", 1],
      ["CLOSED_WON", 1],
    ]);
    expect(steps.map((s) => s.rate)).toEqual([null, 1, 0.5, 0.5, 1]);
  });

  it("no deals gives zero counts and no rates", () => {
    expect(stageConversion([], OPEN).every((s) => s.reached === 0 && s.rate === null)).toBe(true);
  });

  it("an organisation that switched a stage off has one step fewer", () => {
    const three: Stage[] = ["QUALIFY", "PROPOSE", "NEGOTIATE"];
    // The deal sitting in the switched-off stage has not reached any stage that is used.
    expect(stageConversion(DEALS, three).map((s) => s.reached)).toEqual([3, 2, 1, 1]);
  });
});

describe("time in stage", () => {
  it("adds a second stay in a stage to the first, and an open stay runs to now", () => {
    const days = stageDays(back, OPEN, NOW);
    expect(days.get("QUALIFY")).toBe(4);
    expect(days.get("PROPOSE")).toBe(6);
    // 4 to 10, then 16 to now (100).
    expect(days.get("DISCOVER")).toBe(6 + 84);
  });

  it("time in a closed stage is not counted", () => {
    expect([...stageDays(won, OPEN, NOW).keys()]).toEqual(OPEN);
  });

  it("is the median over the deals that were in the stage", () => {
    const t = timeInStage(DEALS, OPEN, NOW);
    expect(t.find((s) => s.stage === "QUALIFY")).toEqual({
      stage: "QUALIFY",
      medianDays: 4,
      deals: 3,
    });
    // Discover: won 10, back 90, lost 6, skip 10.
    expect(t.find((s) => s.stage === "DISCOVER")).toEqual({
      stage: "DISCOVER",
      medianDays: 10,
      deals: 4,
    });
    expect(timeInStage([], OPEN, NOW)[0]).toEqual({ stage: "QUALIFY", medianDays: null, deals: 0 });
  });
});

const lead = (id: string, extra: Partial<FunnelLead> = {}): FunnelLead => ({
  id,
  company: id,
  status: "NEW",
  createdAt: D(0),
  firstTouchAt: null,
  convertedOpportunityId: null,
  ...extra,
});
const LEADS = [
  lead("a", {
    status: "CONVERTED",
    convertedOpportunityId: "won",
    firstTouchAt: new Date(D(0).getTime() + 2 * 3_600_000),
  }),
  lead("b", { status: "CONTACTED", firstTouchAt: new Date(D(0).getTime() + 30 * 60_000) }),
  lead("c", { status: "QUALIFIED", firstTouchAt: new Date(D(0).getTime() + 10 * 3_600_000) }),
  lead("d"),
  lead("suggested", { status: "SUGGESTED" }),
  lead("rejected", { status: "REJECTED" }),
];

describe("leads", () => {
  it("lead to deal leaves out suggested and rejected leads", () => {
    expect(leadToDeal(LEADS)).toEqual({ leads: 4, converted: 1, rate: 0.25 });
    expect(leadToDeal([])).toEqual({ leads: 0, converted: 0, rate: null });
  });

  it("first touch is the median hours over the leads touched", () => {
    expect(firstTouch(LEADS)).toEqual({ touched: 3, untouched: 1, medianHours: 2 });
    expect(firstTouch([lead("x")]).medianHours).toBeNull();
  });
});

describe("deals and lost reasons", () => {
  it("deal to won is won over opened", () => {
    expect(dealToWon(DEALS)).toEqual({ deals: 4, won: 1, lost: 1, rate: 0.25 });
    expect(dealToWon([]).rate).toBeNull();
  });

  it("ranks reasons by count, then value; a note does not split a reason", () => {
    const more = [
      lost,
      deal("l2", "CLOSED_LOST", [], { lostReason: "Timing", amount: 50 }),
      deal("l3", "CLOSED_LOST", [], { lostReason: "Timing: next year", amount: 50 }),
      deal("l4", "CLOSED_LOST", [], { lostReason: null, amount: 900 }),
    ];
    expect(lostReasons(more)).toEqual([
      { reason: "Timing", count: 2, value: 100 },
      { reason: "No reason given", count: 1, value: 900 },
      { reason: "Price", count: 1, value: 300 },
    ]);
    expect(reasonOf("  ")).toBe("No reason given");
  });
});

describe("drill-down", () => {
  const drill = (key: string) => drillDown(key, DEALS, LEADS, OPEN, NOW, label);

  it("each figure lists the records behind it", () => {
    expect(drill("reach:PROPOSE")?.rows.map((r) => r.id)).toEqual(["back", "won"]);
    expect(drill("reach:CLOSED_WON")?.title).toBe("Deals that reached closed_won");
    expect(drill("days:DISCOVER")?.rows.map((r) => [r.id, "days" in r ? r.days : 0])).toEqual([
      ["back", 90],
      ["skip", 10],
      ["won", 10],
      ["lost", 6],
    ]);
    expect(drill("deals")?.rows).toHaveLength(4);
    expect(drill("won")?.rows.map((r) => r.id)).toEqual(["won"]);
    expect(drill("lost")?.rows.map((r) => r.id)).toEqual(["lost"]);
    expect(drill("reason:Price")?.rows.map((r) => r.id)).toEqual(["lost"]);
    expect(drill("leads")?.rows).toHaveLength(4);
    expect(drill("converted")?.rows.map((r) => r.id)).toEqual(["a"]);
    expect(drill("touched")?.rows.map((r) => r.id)).toEqual(["c", "a", "b"]);
    expect(drill("untouched")?.rows.map((r) => r.id)).toEqual(["d"]);
  });

  it("an unknown or malformed key opens nothing", () => {
    expect(drill("nope")).toBeNull();
    expect(drill("reach:LOST")).toBeNull();
    expect(drill("days:CLOSED_WON")).toBeNull();
  });
});

describe("buildFunnel and formatting", () => {
  it("puts every figure together", () => {
    const f = buildFunnel(DEALS, LEADS, OPEN, NOW);
    expect(f.conversion).toHaveLength(5);
    expect(f.timeInStage).toHaveLength(4);
    expect(f.dealToWon.won).toBe(1);
    expect(f.leadToDeal.converted).toBe(1);
    expect(f.firstTouch.touched).toBe(3);
    expect(f.lostReasons[0]?.reason).toBe("Price");
  });

  it("formats days and hours", () => {
    expect(formatDays(null)).toBe("-");
    expect(formatDays(1)).toBe("1 day");
    expect(formatDays(3.5)).toBe("3.5 days");
    expect(formatHours(null)).toBe("-");
    expect(formatHours(0.5)).toBe("30 min");
    expect(formatHours(6)).toBe("6 h");
    expect(formatHours(60)).toBe("2.5 days");
  });
});
