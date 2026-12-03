import type { CommitteeRole, Grade, Lifecycle } from "@prisma/client";

import type { DefaultStage as Stage } from "@/modules/pipeline/types";
import { describe, expect, it } from "vitest";

import { COMMITTEE_ROLE_WEIGHT } from "@/modules/abm/service";
import {
  DEFAULT_STAGE_CONFIG,
  DEFAULT_STAGE_PROBABILITY as STAGE_PROBABILITY,
  stageName,
  stageProbability,
} from "@/modules/pipeline/service";

import {
  BUDGET_FACTOR,
  COMPETITOR_FACTOR,
  computeScore,
  daysBetween,
  downgradeOnce,
  GRADE_THRESHOLDS,
  gradeFor,
  HEALTH_FACTOR,
  median,
  RECENCY_BANDS,
  recencyFactor,
  SIZE_FIT,
  sizeFitFactor,
  STALE_DOWNGRADE_DAYS,
  weightedValue,
  type ScoreInput,
} from "./service";

// E4-01: computeScore is a pure function that follows
// docs/01-product/02-scoring-and-grading-spec.md exactly. Every table below is copied from the
// spec; a spec change means a change here in the same PR (test strategy, rule 7).

const member = (role: CommitteeRole, engaged = false) => ({ role, engaged });

/** The spec's worked example: Negotiate, committee 0.7, engagement 60, everything else 1.0. */
const example: ScoreInput = {
  stage: "NEGOTIATE",
  amount: 500_000_00,
  committee: [member("ECONOMIC_BUYER"), member("CHAMPION")],
  engagementScore: 60,
  daysSinceActivity: 3,
  sectorMedianAmount: 500_000_00,
  lifecycle: "ACTIVE",
  competitorPresent: false,
  budgetConfirmed: true,
};

const score = (over: Partial<ScoreInput>) => computeScore({ ...example, ...over });

describe("computeScore: the spec's worked example", () => {
  it("Negotiate, committee 0.7, engagement 60 gives 58 / GOLD", () => {
    const out = computeScore(example);
    expect(out.score).toBe(58);
    expect(out.grade).toBe("GOLD");
  });

  // E12-17: stages are each organisation's own list; on the standard list the example holds.
  it("gives 58 / GOLD for an organisation on the standard stages, read from its stage list", () => {
    const out = computeScore({
      ...example,
      stageProbability: stageProbability(DEFAULT_STAGE_CONFIG, "NEGOTIATE"),
      stageLabel: stageName(DEFAULT_STAGE_CONFIG, "NEGOTIATE"),
    });
    expect(out.score).toBe(58);
    expect(out.grade).toBe("GOLD");
    expect(out.factors[0]).toMatchObject({ key: "stage", value: 0.75, label: "Stage: Negotiate" });
  });

  it("weighted value is amount x p_stage x (0.8 + 0.4 x score/100)", () => {
    // 500,000 x 0.75 x (0.8 + 0.4 x 0.58) = 387,000
    expect(computeScore(example).weightedValue).toBe(387_000_00);
  });

  it("lists the factor multipliers the spec shows: stage 0.75, committee 0.88, engagement 0.88", () => {
    const byKey = Object.fromEntries(computeScore(example).factors.map((f) => [f.key, f]));
    expect(byKey.stage).toMatchObject({ value: 0.75, impact: "+", label: "Stage: Negotiate" });
    expect(byKey.committee).toMatchObject({ value: 0.88, impact: "-" });
    expect(byKey.committee!.label).toBe("Committee coverage 70% (no Technical buyer, Procurement)");
    expect(byKey.engagement).toMatchObject({ value: 0.88, impact: "+" });
    expect(byKey.recency).toMatchObject({
      value: 1,
      impact: "+",
      label: "Last activity 3 days ago",
    });
  });

  it("lists every one of the eight factors, each with an impact sign", () => {
    const out = computeScore(example);
    expect(out.factors.map((f) => f.key)).toEqual([
      "stage",
      "committee",
      "engagement",
      "recency",
      "size",
      "health",
      "competitor",
      "budget",
    ]);
    for (const f of out.factors) expect(["+", "-"]).toContain(f.impact);
  });
});

describe("stage probability band", () => {
  // With every other factor at its maximum the score is 100 x p_stage.
  const full: Partial<ScoreInput> = {
    committee: [
      member("ECONOMIC_BUYER"),
      member("CHAMPION"),
      member("TECHNICAL_BUYER"),
      member("PROCUREMENT"),
    ],
    engagementScore: 100,
  };
  it.each<[Stage, number]>([
    ["QUALIFY", 10],
    ["DISCOVER", 25],
    ["PROPOSE", 50],
    ["NEGOTIATE", 75],
    ["CLOSED_WON", 100],
    ["CLOSED_LOST", 0],
  ])("%s scores %i with every other factor at 1.0", (stage, expected) => {
    expect(score({ ...full, stage }).score).toBe(expected);
  });
});

describe("committee coverage band: score x (0.6 + 0.4 x c_bc)", () => {
  it.each<[string, CommitteeRole[], number]>([
    ["nobody", [], 0.6],
    ["procurement only (0.1)", ["PROCUREMENT"], 0.64],
    ["technical only (0.2)", ["TECHNICAL_BUYER"], 0.68],
    ["champion only (0.3)", ["CHAMPION"], 0.72],
    ["economic buyer only (0.4)", ["ECONOMIC_BUYER"], 0.76],
    ["all four (1.0)", ["ECONOMIC_BUYER", "CHAMPION", "TECHNICAL_BUYER", "PROCUREMENT"], 1],
    ["two champions count once", ["CHAMPION", "CHAMPION"], 0.72],
    ["users and blockers add nothing", ["USER", "BLOCKER", "INFLUENCER"], 0.6],
  ])("%s -> %f", (_name, roles, expected) => {
    const f = score({ committee: roles.map((r) => member(r)) }).factors.find(
      (x) => x.key === "committee",
    )!;
    expect(f.value).toBeCloseTo(expected, 10);
  });

  it("adding a technical buyer raises the score (TC-21)", () => {
    const before = computeScore(example).score;
    const after = score({ committee: [...example.committee, member("TECHNICAL_BUYER")] }).score;
    expect(after).toBeGreaterThan(before);
    expect(after).toBe(63); // 75 x 0.96 x 0.88
  });
});

describe("engagement band: score x (0.7 + 0.3 x e/100)", () => {
  it.each([
    [0, 0.7],
    [25, 0.775],
    [60, 0.88],
    [100, 1],
    [140, 1], // capped at 100
    [-5, 0.7], // never below 0
  ])("engagement %i -> %f", (e, expected) => {
    const f = score({ engagementScore: e }).factors.find((x) => x.key === "engagement")!;
    expect(f.value).toBeCloseTo(expected, 10);
  });

  it("names the events behind the score when they are given", () => {
    const f = score({ engagementMix: { DC_TOUR: 1, DEMO: 2 } }).factors.find(
      (x) => x.key === "engagement",
    )!;
    expect(f.label).toBe("Engagement 60/100 (DC tour, 2 demos)");
  });
});

describe("recency band", () => {
  it.each([
    [0, 1],
    [7, 1],
    [8, 0.8],
    [14, 0.8],
    [15, 0.5],
    [30, 0.5],
    [31, 0.2],
    [400, 0.2],
  ])("%i days since the last activity -> %f", (days, expected) => {
    expect(recencyFactor(days)).toBe(expected);
  });

  it("says how long ago in the label", () => {
    const label = (d: number) => score({ daysSinceActivity: d }).factors[3]!.label;
    expect(label(0)).toBe("Last activity today");
    expect(label(1)).toBe("Last activity 1 day ago");
    expect(label(45)).toBe("Last activity 45 days ago");
  });
});

describe("deal size fit band: 0.5x to 2x the sector median is 1.0, outside is 0.7", () => {
  it.each([
    [100, 100, 1],
    [50, 100, 1],
    [200, 100, 1],
    [49, 100, 0.7],
    [201, 100, 0.7],
    [100, null, 1], // no other deals in the sector to compare with
    [100, 0, 1],
  ])("amount %i against median %s -> %f", (amount, median, expected) => {
    expect(sizeFitFactor(amount, median)).toBe(expected);
  });
});

describe("account health band", () => {
  it.each<[Lifecycle, number]>([
    ["ACTIVE", 1],
    ["ONBOARDING", 0.9],
    ["PROSPECT", 0.8],
    ["AT_RISK", 0.5],
    ["CHURNED", 0.2],
  ])("%s -> %f", (lifecycle, expected) => {
    expect(HEALTH_FACTOR[lifecycle]).toBe(expected);
    expect(score({ lifecycle }).factors.find((f) => f.key === "health")!.value).toBe(expected);
  });

  it("uses the account's health score when it is given (lifecycle x escalations, E2-06)", () => {
    const f = score({ lifecycle: "ACTIVE", healthScore: 0.8 }).factors.find(
      (x) => x.key === "health",
    )!;
    expect(f.value).toBe(0.8);
    expect(f.impact).toBe("-");
  });
});

describe("competitor and budget flags", () => {
  it("competitor present multiplies by 0.85, none by 1.0", () => {
    expect(score({ competitorPresent: true }).factors[6]).toMatchObject({
      value: 0.85,
      impact: "-",
    });
    expect(score({ competitorPresent: false }).factors[6]).toMatchObject({
      value: 1,
      impact: "+",
    });
    expect(score({ competitorPresent: true }).score).toBe(49); // 58.08 x 0.85
  });

  it("budget not confirmed multiplies by 0.7, confirmed by 1.0", () => {
    expect(score({ budgetConfirmed: false }).factors[7]).toMatchObject({ value: 0.7, impact: "-" });
    expect(score({ budgetConfirmed: true }).factors[7]).toMatchObject({ value: 1, impact: "+" });
    expect(score({ budgetConfirmed: false }).score).toBe(41); // 58.08 x 0.7
  });
});

describe("the score is a whole number from 0 to 100", () => {
  it("rounds to the nearest whole number", () => {
    // 50 x 0.76 x 0.88 = 33.44
    expect(score({ stage: "PROPOSE", committee: [member("ECONOMIC_BUYER")] }).score).toBe(33);
  });

  it("is 0 for a lost deal and its weighted value is 0", () => {
    const out = score({ stage: "CLOSED_LOST" });
    expect(out.score).toBe(0);
    expect(out.weightedValue).toBe(0);
  });
});

describe("weightedValue", () => {
  it.each<[number, Stage, number, number]>([
    [1_000_00, "QUALIFY", 0, 80_00], // 1000 x 0.1 x 0.8
    [1_000_00, "NEGOTIATE", 100, 900_00], // 1000 x 0.75 x 1.2
    [1_000_00, "PROPOSE", 50, 500_00], // 1000 x 0.5 x 1.0
    [333_33, "DISCOVER", 37, 79_00], // 33333 x 0.25 x 0.948 = 7899.9 -> whole ngwee
  ])("amount %i at %s with score %i -> %i", (amount, stage, s, expected) => {
    expect(weightedValue(amount, stage, s)).toBe(expected);
  });
});

describe("grade thresholds and their extra rules", () => {
  const ebEngaged = [member("ECONOMIC_BUYER", true), member("CHAMPION")];
  const ebNotEngaged = [member("ECONOMIC_BUYER", false), member("CHAMPION")];
  const noChampion = [member("ECONOMIC_BUYER", true)];

  it.each<[string, number, Parameters<typeof gradeFor>[1], Grade]>([
    ["75, buyer engaged, budget", 75, { committee: ebEngaged, budgetConfirmed: true }, "PLATINUM"],
    [
      "100, buyer engaged, budget",
      100,
      { committee: ebEngaged, budgetConfirmed: true },
      "PLATINUM",
    ],
    ["75 but budget not confirmed", 75, { committee: ebEngaged, budgetConfirmed: false }, "GOLD"],
    ["75 but buyer not engaged", 75, { committee: ebNotEngaged, budgetConfirmed: true }, "GOLD"],
    ["90, no champion, no budget", 90, { committee: noChampion, budgetConfirmed: false }, "SILVER"],
    ["74 with a champion", 74, { committee: ebEngaged, budgetConfirmed: true }, "GOLD"],
    ["55 with a champion", 55, { committee: ebNotEngaged, budgetConfirmed: false }, "GOLD"],
    ["55 without a champion", 55, { committee: noChampion, budgetConfirmed: true }, "SILVER"],
    ["54", 54, { committee: ebEngaged, budgetConfirmed: true }, "SILVER"],
    ["35", 35, { committee: [], budgetConfirmed: false }, "SILVER"],
    ["34", 34, { committee: ebEngaged, budgetConfirmed: true }, "BRONZE"],
    ["0", 0, { committee: [], budgetConfirmed: false }, "BRONZE"],
  ])("%s -> %s", (_name, s, facts, expected) => {
    expect(gradeFor(s, facts)).toBe(expected);
  });

  it("PLATINUM needs score 75+, the economic buyer engaged and budget confirmed (TC-22)", () => {
    const all: ScoreInput = {
      ...example,
      committee: [
        member("ECONOMIC_BUYER", true),
        member("CHAMPION"),
        member("TECHNICAL_BUYER"),
        member("PROCUREMENT"),
      ],
      engagementScore: 100,
    };
    expect(computeScore(all)).toMatchObject({ score: 75, grade: "PLATINUM" });
  });
});

describe("the 30-day downgrade", () => {
  it.each<[Grade, Grade]>([
    ["PLATINUM", "GOLD"],
    ["GOLD", "SILVER"],
    ["SILVER", "BRONZE"],
    ["BRONZE", "BRONZE"],
  ])("%s drops to %s", (from, to) => {
    expect(downgradeOnce(from)).toBe(to);
  });

  it("applies after more than 30 days with no activity, not at 30", () => {
    expect(gradeFor(60, { committee: [member("CHAMPION")], budgetConfirmed: false }, 30)).toBe(
      "GOLD",
    );
    expect(gradeFor(60, { committee: [member("CHAMPION")], budgetConfirmed: false }, 31)).toBe(
      "SILVER",
    );
  });

  it("drops exactly one grade however long the deal has been quiet", () => {
    const facts = { committee: [member("ECONOMIC_BUYER", true)], budgetConfirmed: true };
    expect(
      gradeFor(80, { ...facts, committee: [...facts.committee, member("CHAMPION")] }, 400),
    ).toBe("GOLD");
  });
});

describe("next best actions come from the factors that hold the score down", () => {
  it("the worked example asks for the missing committee roles", () => {
    expect(computeScore(example).nextBestActions).toEqual([
      "Add a technical stakeholder",
      "Bring procurement into the deal",
    ]);
  });

  it("an unconfirmed budget, a quiet deal and a competitor each get an action", () => {
    const out = score({
      committee: [
        member("ECONOMIC_BUYER", true),
        member("CHAMPION"),
        member("TECHNICAL_BUYER"),
        member("PROCUREMENT"),
      ],
      budgetConfirmed: false,
      daysSinceActivity: 20,
      competitorPresent: true,
      engagementScore: 10,
    });
    expect(out.nextBestActions).toEqual([
      "Book a data-centre tour or demo",
      "Log a call or meeting this week",
      "Position against the competitor",
      "Confirm budget owner",
    ]);
  });

  it("a deal with nothing holding it back has no actions", () => {
    const out = score({
      committee: [
        member("ECONOMIC_BUYER", true),
        member("CHAMPION"),
        member("TECHNICAL_BUYER"),
        member("PROCUREMENT"),
      ],
      engagementScore: 100,
    });
    expect(out.nextBestActions).toEqual([]);
  });

  it("an economic buyer who is on the committee but not engaged gets an action", () => {
    const out = score({
      committee: [
        member("ECONOMIC_BUYER", false),
        member("CHAMPION"),
        member("TECHNICAL_BUYER"),
        member("PROCUREMENT"),
      ],
      engagementScore: 100,
    });
    expect(out.nextBestActions).toEqual(["Engage the economic buyer"]);
  });
});

describe("helpers the recompute uses (E4-02)", () => {
  it("median: the middle value, the mean of two middles, null when empty", () => {
    expect(median([])).toBeNull();
    expect(median([5])).toBe(5);
    expect(median([9, 1, 5])).toBe(5);
    expect(median([1, 3, 5, 100])).toBe(4);
  });

  it("daysBetween: whole days, never negative", () => {
    const at = (iso: string) => new Date(iso);
    expect(daysBetween(at("2026-11-01T10:00:00Z"), at("2026-11-04T09:59:00Z"))).toBe(2);
    expect(daysBetween(at("2026-11-01T10:00:00Z"), at("2026-11-04T10:00:00Z"))).toBe(3);
    expect(daysBetween(at("2026-11-05T00:00:00Z"), at("2026-11-04T00:00:00Z"))).toBe(0);
  });
});

// ADR-005: an organisation can rename its stages and set their win probabilities.
describe("computeScore with an organisation's own stage settings", () => {
  const base = {
    stage: "NEGOTIATE" as const,
    amount: 50_000_000,
    committee: [
      { role: "ECONOMIC_BUYER" as const, engaged: true },
      { role: "CHAMPION" as const, engaged: true },
    ],
    engagementScore: 60,
    daysSinceActivity: 0,
    sectorMedianAmount: null,
    lifecycle: "ACTIVE" as const,
    competitorPresent: false,
    budgetConfirmed: true,
  };

  it("scores with the organisation's probability instead of the spec's", () => {
    const standard = computeScore(base);
    const cautious = computeScore({ ...base, stageProbability: 0.5 });
    expect(cautious.score).toBeLessThan(standard.score);
    expect(cautious.factors.find((f) => f.key === "stage")?.value).toBe(0.5);
    // Weighted value follows the same probability: amount x p x (0.8 + 0.4 x score/100).
    expect(cautious.weightedValue).toBe(
      Math.round(base.amount * 0.5 * (0.8 + (0.4 * cautious.score) / 100)),
    );
  });

  it("explains the stage by the organisation's name for it", () => {
    const out = computeScore({ ...base, stageLabel: "Contract review" });
    expect(out.factors.find((f) => f.key === "stage")?.label).toBe("Stage: Contract review");
  });

  // E12-17: a stage of the organisation's own has no standard probability; the score reads
  // only the probability the organisation gave it (scoring spec, "Stages").
  it("scores a stage of the organisation's own by its probability and name", () => {
    const own = computeScore({
      ...base,
      stage: "SITE_SURVEY",
      stageProbability: 0.5,
      stageLabel: "Site survey",
    });
    expect(own.score).toBe(computeScore({ ...base, stageProbability: 0.5 }).score);
    expect(own.factors.find((f) => f.key === "stage")).toMatchObject({
      label: "Stage: Site survey",
      value: 0.5,
    });
  });

  it("an organisation on the standard stages scores exactly as the spec's defaults", () => {
    const out = computeScore({
      ...base,
      stageProbability: stageProbability(DEFAULT_STAGE_CONFIG, "NEGOTIATE"),
      stageLabel: stageName(DEFAULT_STAGE_CONFIG, "NEGOTIATE"),
    });
    expect(out).toEqual(computeScore(base));
  });

  it("is unchanged when no settings are passed (the spec's values)", () => {
    expect(computeScore({ ...base, stageProbability: 0.75, stageLabel: "Negotiate" })).toEqual(
      computeScore(base),
    );
  });
});

// E10-03: gap-fill against the spec. The tables below restate the spec's Inputs table, grade
// table and worked example so that every band is proven both as a constant and end to end.

describe("the factor tables in code are the spec's Inputs table", () => {
  it.each<[Stage, number]>([
    ["QUALIFY", 0.1],
    ["DISCOVER", 0.25],
    ["PROPOSE", 0.5],
    ["NEGOTIATE", 0.75],
    ["CLOSED_WON", 1],
    ["CLOSED_LOST", 0],
  ])("p_stage for %s is %f", (stage, p) => {
    expect(STAGE_PROBABILITY[stage]).toBe(p);
  });

  it.each<[CommitteeRole, number]>([
    ["ECONOMIC_BUYER", 0.4],
    ["CHAMPION", 0.3],
    ["TECHNICAL_BUYER", 0.2],
    ["PROCUREMENT", 0.1],
  ])("committee weight for %s is %f", (role, w) => {
    expect(COMMITTEE_ROLE_WEIGHT[role]).toBe(w);
  });

  it.each<[Lifecycle, number]>([
    ["ACTIVE", 1],
    ["ONBOARDING", 0.9],
    ["PROSPECT", 0.8],
    ["AT_RISK", 0.5],
  ])("health for %s is %f", (lifecycle, h) => {
    expect(HEALTH_FACTOR[lifecycle]).toBe(h);
  });

  it("recency bands are 0-7d 1.0, 8-14 0.8, 15-30 0.5, over 30 0.2", () => {
    expect(RECENCY_BANDS.map((b) => [b.maxDays, b.factor])).toEqual([
      [7, 1],
      [14, 0.8],
      [30, 0.5],
      [Number.POSITIVE_INFINITY, 0.2],
    ]);
  });

  it("size fit, competitor and budget factors are the spec's", () => {
    expect(SIZE_FIT).toEqual({ min: 0.5, max: 2, inside: 1, outside: 0.7 });
    expect(COMPETITOR_FACTOR).toEqual({ none: 1, present: 0.85 });
    expect(BUDGET_FACTOR).toEqual({ confirmed: 1, unconfirmed: 0.7 });
  });

  it("grade thresholds are Platinum 75, Gold 55, Silver 35, Bronze below; downgrade after 30 days", () => {
    expect(GRADE_THRESHOLDS.map((t) => [t.grade, t.min])).toEqual([
      ["PLATINUM", 75],
      ["GOLD", 55],
      ["SILVER", 35],
      ["BRONZE", 0],
    ]);
    expect(STALE_DOWNGRADE_DAYS).toBe(30);
  });
});

describe("every factor band end to end: the worked example (58.08 before rounding) with one change", () => {
  // Worked example: 75 x 0.88 x 0.88 = 58.08, GOLD (champion on the committee).
  it.each<[string, Partial<ScoreInput>, number, Grade]>([
    ["recency 7 days (1.0)", { daysSinceActivity: 7 }, 58, "GOLD"],
    ["recency 8 days (0.8)", { daysSinceActivity: 8 }, 46, "SILVER"], // 46.46
    ["recency 14 days (0.8)", { daysSinceActivity: 14 }, 46, "SILVER"],
    ["recency 15 days (0.5)", { daysSinceActivity: 15 }, 29, "BRONZE"], // 29.04
    ["recency 30 days (0.5)", { daysSinceActivity: 30 }, 29, "BRONZE"],
    ["recency 31 days (0.2)", { daysSinceActivity: 31 }, 12, "BRONZE"], // 11.62
    ["size at 0.5x the median (1.0)", { amount: 250_000_00 }, 58, "GOLD"],
    ["size at 2x the median (1.0)", { amount: 1_000_000_00 }, 58, "GOLD"],
    ["size below 0.5x the median (0.7)", { amount: 249_999_00 }, 41, "SILVER"], // 40.66
    ["size above 2x the median (0.7)", { amount: 1_000_001_00 }, 41, "SILVER"],
    ["health Onboarding (0.9)", { lifecycle: "ONBOARDING" }, 52, "SILVER"], // 52.27
    ["health Prospect (0.8)", { lifecycle: "PROSPECT" }, 46, "SILVER"],
    ["health At-risk (0.5)", { lifecycle: "AT_RISK" }, 29, "BRONZE"],
    ["competitor present (0.85)", { competitorPresent: true }, 49, "SILVER"], // 49.37
    ["budget not confirmed (0.7)", { budgetConfirmed: false }, 41, "SILVER"],
    [
      "competitor and no budget (0.85 x 0.7)",
      { competitorPresent: true, budgetConfirmed: false },
      35, // 34.56
      "SILVER",
    ],
  ])("%s -> %i / %s", (_name, over, expectedScore, expectedGrade) => {
    const out = score(over);
    expect(out.score).toBe(expectedScore);
    expect(out.grade).toBe(expectedGrade);
  });
});

describe("grade rules at every threshold, with and without the 30-day downgrade", () => {
  const platinumFacts = {
    committee: [member("ECONOMIC_BUYER", true), member("CHAMPION")],
    budgetConfirmed: true,
  };
  const championOnly = { committee: [member("CHAMPION")], budgetConfirmed: false };
  const nobody = { committee: [], budgetConfirmed: false };

  it.each<[string, number, Parameters<typeof gradeFor>[1], number, Grade]>([
    // Platinum's extra rule is the economic buyer and budget; the spec asks nothing more.
    [
      "80, buyer engaged and budget, no champion",
      80,
      { committee: [member("ECONOMIC_BUYER", true)], budgetConfirmed: true },
      0,
      "PLATINUM",
    ],
    ["74 without a champion", 74, nobody, 0, "SILVER"],
    ["Platinum at 75, active today", 75, platinumFacts, 0, "PLATINUM"],
    ["Platinum at 75, quiet 30 days", 75, platinumFacts, 30, "PLATINUM"],
    ["Platinum at 75, quiet 31 days", 75, platinumFacts, 31, "GOLD"],
    ["Gold at 55, quiet 31 days", 55, championOnly, 31, "SILVER"],
    ["Silver at 35, quiet 31 days", 35, nobody, 31, "BRONZE"],
    ["Bronze at 34, quiet 31 days", 34, nobody, 31, "BRONZE"],
  ])("%s -> %s", (_name, s, facts, days, expected) => {
    expect(gradeFor(s, facts, days)).toBe(expected);
  });
});
