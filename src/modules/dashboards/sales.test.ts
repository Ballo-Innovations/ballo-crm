import type { Grade } from "@prisma/client";

import type { DefaultStage as Stage } from "@/modules/pipeline/types";
import { describe, expect, it } from "vitest";

import { buildBoard, buildStageConfig } from "@/modules/pipeline/service";

import { buildSalesDashboard, leadToWon, STALE_AFTER_DAYS, type SalesDeal } from "./service";

// E6-05: the sales dashboard. Dashboards spec: "Pipeline by stage (count, value, weighted),
// conversion funnel, stale deals (>14d), grade distribution, rep leaderboard." Goal G1: "Stage
// totals on the kanban equal the stage totals on the sales dashboard."

const NOW = new Date("2026-11-20T08:00:00Z");
const DAY = 86_400_000;
let n = 0;
const deal = (over: Partial<SalesDeal>): SalesDeal => ({
  id: `d${++n}`,
  name: `Deal ${n}`,
  account: "Kafue Foods",
  stage: "QUALIFY" as Stage,
  grade: "BRONZE" as Grade,
  score: 5,
  amount: 100_00,
  weightedValue: 9_00,
  ownerId: "u1",
  owner: "Mutale Banda",
  lastActivityAt: new Date(NOW.getTime() - DAY),
  ...over,
});

const deals = [
  deal({ stage: "QUALIFY", amount: 100_00 }),
  deal({ stage: "QUALIFY", amount: 300_00, lastActivityAt: new Date(NOW.getTime() - 20 * DAY) }),
  deal({ stage: "DISCOVER", amount: 200_00, grade: "BRONZE" }),
  deal({
    stage: "PROPOSE",
    amount: 400_00,
    grade: "SILVER",
    weightedValue: 190_00,
    ownerId: "u2",
    owner: "Bwalya Phiri",
  }),
  deal({
    stage: "NEGOTIATE",
    amount: 800_00,
    grade: "GOLD",
    weightedValue: 640_00,
    ownerId: "u2",
    owner: "Bwalya Phiri",
    lastActivityAt: new Date(NOW.getTime() - 15 * DAY),
  }),
  deal({ stage: "NEGOTIATE", amount: 600_00, grade: "PLATINUM", weightedValue: 500_00 }),
  deal({ stage: "CLOSED_WON", amount: 1_000_00, ownerId: "u2", owner: "Bwalya Phiri" }),
  deal({ stage: "CLOSED_WON", amount: 500_00 }),
  deal({ stage: "CLOSED_LOST", amount: 700_00 }),
  deal({ stage: "CLOSED_LOST", amount: 50_00, ownerId: "u2", owner: "Bwalya Phiri" }),
];
const d = buildSalesDashboard(deals, NOW);

describe("pipeline by stage", () => {
  it("has count, value and weighted for the four open stages", () => {
    expect(d.stages.map((s) => [s.stage, s.count, s.total])).toEqual([
      ["QUALIFY", 2, 400_00],
      ["DISCOVER", 1, 200_00],
      ["PROPOSE", 1, 400_00],
      ["NEGOTIATE", 2, 1_400_00],
    ]);
  });

  it("equals the kanban's column totals for the same deals, number for number", () => {
    const board = buildBoard(deals);
    expect(d.stages).toEqual(
      board.map((c) => ({ stage: c.stage, count: c.count, total: c.total, weighted: c.weighted })),
    );
  });

  it("sums the open pipeline", () => {
    expect(d.open).toEqual({
      count: 6,
      total: 2_400_00,
      weighted: d.stages.reduce((s, x) => s + x.weighted, 0),
    });
  });
});

describe("conversion funnel", () => {
  it("counts the deals that reached each stage, and the share that moved on from the one before", () => {
    // 10 deals entered Qualify. Reached Discover or later: 6 (the lost ones stopped somewhere
    // unknown and are counted at Qualify only). Propose or later: 5. Negotiate or later: 4. Won: 2.
    expect(d.funnel).toEqual([
      { step: "QUALIFY", label: "Qualify", count: 10, fromPrevious: null },
      { step: "DISCOVER", label: "Discover", count: 6, fromPrevious: 0.6 },
      { step: "PROPOSE", label: "Propose", count: 5, fromPrevious: 5 / 6 },
      { step: "NEGOTIATE", label: "Negotiate", count: 4, fromPrevious: 0.8 },
      { step: "CLOSED_WON", label: "Closed won", count: 2, fromPrevious: 0.5 },
    ]);
  });

  // E12-17 (dashboards spec): the funnel and the stage table follow the organisation's own
  // stages, in its order, under its names; won is the last step.
  it("follows the organisation's own stages, in its order and under its names", () => {
    const stages = buildStageConfig([
      { key: "INTAKE", name: "Intake", probability: 0.1, order: 1 },
      { key: "TENDER", name: "Tender", probability: 0.6, order: 2 },
      { key: "CLOSED_WON", name: "Signed", probability: 1, order: 3 },
      { key: "CLOSED_LOST", name: "Lost", probability: 0, order: 4 },
    ]);
    const own = buildSalesDashboard(
      [
        deal({ stage: "INTAKE" }),
        deal({ stage: "TENDER" }),
        deal({ stage: "TENDER" }),
        deal({ stage: "CLOSED_WON" }),
        deal({ stage: "CLOSED_LOST" }),
      ],
      NOW,
      stages,
    );
    expect(own.stages.map((s) => [s.stage, s.count])).toEqual([
      ["INTAKE", 1],
      ["TENDER", 2],
    ]);
    expect(own.funnel).toEqual([
      { step: "INTAKE", label: "Intake", count: 5, fromPrevious: null },
      { step: "TENDER", label: "Tender", count: 3, fromPrevious: 0.6 },
      { step: "CLOSED_WON", label: "Signed", count: 1, fromPrevious: 1 / 3 },
    ]);
  });

  it("has no rate after an empty step", () => {
    const f = buildSalesDashboard([], NOW).funnel;
    expect(f.map((s) => s.count)).toEqual([0, 0, 0, 0, 0]);
    expect(f.every((s) => s.fromPrevious === null)).toBe(true);
  });
});

describe("stale deals: open with no activity for more than 14 days", () => {
  it("is 14 days", () => {
    expect(STALE_AFTER_DAYS).toBe(14);
  });

  it("lists them, quietest first, with the days", () => {
    expect(d.stale.map((s) => [s.stage, s.daysQuiet])).toEqual([
      ["QUALIFY", 20],
      ["NEGOTIATE", 15],
    ]);
    expect(d.staleCount).toBe(2);
  });

  it("does not count exactly 14 days, or closed deals", () => {
    const out = buildSalesDashboard(
      [
        deal({ lastActivityAt: new Date(NOW.getTime() - 14 * DAY) }),
        deal({ stage: "CLOSED_WON", lastActivityAt: new Date(NOW.getTime() - 90 * DAY) }),
      ],
      NOW,
    );
    expect(out.stale).toEqual([]);
  });

  it("shows at most eight but counts them all", () => {
    const many = Array.from({ length: 11 }, (_, i) =>
      deal({ lastActivityAt: new Date(NOW.getTime() - (20 + i) * DAY) }),
    );
    const out = buildSalesDashboard(many, NOW);
    expect(out.stale).toHaveLength(8);
    expect(out.staleCount).toBe(11);
    expect(out.stale[0]!.daysQuiet).toBe(30);
  });
});

describe("grade distribution of open deals", () => {
  it("counts each grade, best first, including grades with none", () => {
    expect(d.grades).toEqual([
      { grade: "PLATINUM", count: 1, share: 1 / 6 },
      { grade: "GOLD", count: 1, share: 1 / 6 },
      { grade: "SILVER", count: 1, share: 1 / 6 },
      { grade: "BRONZE", count: 3, share: 0.5 },
    ]);
  });
});

describe("rep leaderboard", () => {
  it("ranks owners by won value, then weighted pipeline, with open deals and win rate", () => {
    expect(d.leaderboard).toEqual([
      {
        rank: 1,
        ownerId: "u2",
        owner: "Bwalya Phiri",
        won: 1_000_00,
        wonCount: 1,
        openCount: 2,
        weightedPipeline: 830_00,
        winRate: 0.5,
      },
      {
        rank: 2,
        ownerId: "u1",
        owner: "Mutale Banda",
        won: 500_00,
        wonCount: 1,
        openCount: 4,
        weightedPipeline: 527_00,
        winRate: 0.5,
      },
    ]);
  });

  it("has no win rate for a rep with nothing closed", () => {
    expect(buildSalesDashboard([deal({})], NOW).leaderboard[0]!.winRate).toBeNull();
  });
});

// Page review (E22-05): with a second pipeline, the Sales dashboard showed its stages at K0 to
// people with no deal in it, and one funnel ran on from Negotiate into Renewal due. It shows the
// stages of the pipelines that have deals in view, and each pipeline's funnel on its own.
describe("pipelines in view", () => {
  const PIPELINES = [
    { key: "MAIN", name: "Main", order: 0, wonName: null, lostName: null },
    { key: "RENEWALS", name: "Renewals", order: 1, wonName: "Renewed", lostName: "Not renewed" },
  ];
  const config = buildStageConfig(
    [
      { key: "QUALIFY", name: "Qualify", probability: 0.1, order: 1 },
      { key: "NEGOTIATE", name: "Negotiate", probability: 0.6, order: 2 },
      { key: "RENEWAL_DUE", name: "Renewal due", probability: 0.5, order: 1, pipelineKey: "RENEWALS" },
      { key: "TERMS_AGREED", name: "Terms agreed", probability: 0.9, order: 2, pipelineKey: "RENEWALS" },
      { key: "CLOSED_WON", name: "Won", probability: 1, order: 9 },
      { key: "CLOSED_LOST", name: "Lost", probability: 0, order: 10 },
    ],
    PIPELINES,
  );
  const main = [
    deal({ stage: "QUALIFY" }),
    deal({ stage: "NEGOTIATE" }),
    deal({ stage: "CLOSED_WON" }),
  ];

  it("leaves out the stages of a pipeline nobody in view has a deal in", () => {
    const view = buildSalesDashboard(main, NOW, config, PIPELINES);
    expect(view.pipelines).toEqual([{ key: "MAIN", name: "Main" }]);
    expect(view.stages.map((s) => s.stage)).toEqual(["QUALIFY", "NEGOTIATE"]);
    expect(view.funnel.map((f) => [f.step, f.label, f.count])).toEqual([
      ["QUALIFY", "Qualify", 3],
      ["NEGOTIATE", "Negotiate", 2],
      ["CLOSED_WON", "Won", 1],
    ]);
  });

  it("shows each pipeline in view with its own stages and funnel, won under its own name", () => {
    const view = buildSalesDashboard(
      [
        ...main,
        deal({ stage: "RENEWAL_DUE", pipelineKey: "RENEWALS" }),
        deal({ stage: "CLOSED_WON", pipelineKey: "RENEWALS" }),
      ],
      NOW,
      config,
      PIPELINES,
    );
    expect(view.pipelines).toEqual([
      { key: "MAIN", name: "Main" },
      { key: "RENEWALS", name: "Renewals" },
    ]);
    expect(view.stages.map((s) => [s.stage, s.count, s.pipeline ?? "MAIN"])).toEqual([
      ["QUALIFY", 1, "MAIN"],
      ["NEGOTIATE", 1, "MAIN"],
      ["RENEWAL_DUE", 1, "RENEWALS"],
      ["TERMS_AGREED", 0, "RENEWALS"],
    ]);
    expect(view.funnel.map((f) => [f.pipeline ?? "MAIN", f.step, f.label, f.count])).toEqual([
      ["MAIN", "QUALIFY", "Qualify", 3],
      ["MAIN", "NEGOTIATE", "Negotiate", 2],
      ["MAIN", "CLOSED_WON", "Won", 1],
      ["RENEWALS", "RENEWAL_DUE", "Renewal due", 2],
      ["RENEWALS", "TERMS_AGREED", "Terms agreed", 1],
      ["RENEWALS", "CLOSED_WON", "Renewed", 1],
    ]);
    // Lead to won adds the pipelines up: 2 won of the 5 that entered.
    expect(leadToWon(view.funnel)).toEqual({ won: 2, entered: 5, rate: 0.4 });
  });

  it("shows the main pipeline when nobody in view has a deal", () => {
    expect(buildSalesDashboard([], NOW, config, PIPELINES).pipelines).toEqual([
      { key: "MAIN", name: "Main" },
    ]);
  });

  it("keeps lead to won as the first step over won for one pipeline", () => {
    expect(leadToWon(d.funnel)).toEqual({ won: 2, entered: 10, rate: 0.2 });
  });
});
