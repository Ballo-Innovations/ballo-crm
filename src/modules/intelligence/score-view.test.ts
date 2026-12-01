import type { CommitteeRole } from "@prisma/client";
import { describe, expect, it } from "vitest";

import { computeScore, gradeNoteFor, toScoreView, type ScoreInput } from "./service";

// E4-03: the explanation drawer. Everything the Score tab shows is built here from the
// explanation payload (design system, "Score explanation"): the UI computes nothing.

const member = (role: CommitteeRole, engaged = false) => ({ role, engaged });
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
const NOW = new Date("2026-11-20T10:00:00Z");
const view = (over: Partial<ScoreInput> = {}, history: Parameters<typeof toScoreView>[1] = []) =>
  toScoreView(computeScore({ ...example, ...over }), history, NOW);

describe("every factor is listed with its impact sign", () => {
  it("lists all eight factors with a sign and the multiplier", () => {
    const v = view();
    expect(v.factors).toHaveLength(8);
    expect(v.factors.map((f) => `${f.impact} ${f.label} x${f.multiplier}`)).toEqual([
      "+ Stage: Negotiate x0.75",
      "- Committee coverage 70% (no Technical buyer, Procurement) x0.88",
      "+ Engagement 60/100 x0.88",
      "+ Last activity 3 days ago x1.00",
      "+ Deal size fits the sector x1.00",
      "+ Account health: Active x1.00",
      "+ No competitor x1.00",
      "+ Budget confirmed x1.00",
    ]);
  });
});

describe("summary sentence", () => {
  it("names the stage, its starting points, the factor costing the most and how many others", () => {
    expect(view().summary).toEqual({
      stage: "Negotiate",
      start: 75,
      worst: "committee coverage 70% (no Technical buyer, Procurement)",
      others: 1,
    });
  });

  it("says nothing is holding it back when every factor is at 1.0", () => {
    const v = view({
      committee: [
        member("ECONOMIC_BUYER", true),
        member("CHAMPION"),
        member("TECHNICAL_BUYER"),
        member("PROCUREMENT"),
      ],
      engagementScore: 100,
    });
    expect(v.summary).toEqual({ stage: "Negotiate", start: 75, worst: null, others: 0 });
  });

  it("picks the factor that removes the most points, not the first one", () => {
    const v = view({ budgetConfirmed: false });
    expect(v.summary.worst).toBe("budget not confirmed");
    expect(v.summary.others).toBe(2);
  });
});

describe("waterfall: where the points went", () => {
  it("starts at the stage's points, drops for each factor below 1.0, and ends at the score", () => {
    const v = view();
    expect(v.waterfall).toEqual([
      { key: "stage", label: "Stage", kind: "start", points: 75, from: 0, to: 75 },
      { key: "committee", label: "Committee", kind: "drop", points: -9, from: 66, to: 75 },
      { key: "engagement", label: "Engagement", kind: "drop", points: -8, from: 58, to: 66 },
      { key: "score", label: "Score", kind: "total", points: 58, from: 0, to: 58 },
    ]);
  });

  it("leaves out factors at 1.0", () => {
    expect(view().waterfall.map((r) => r.key)).not.toContain("recency");
  });

  it("the drops always add up to start minus score", () => {
    const cases: Partial<ScoreInput>[] = [
      {},
      { budgetConfirmed: false, competitorPresent: true },
      { daysSinceActivity: 20, engagementScore: 10, lifecycle: "PROSPECT" },
      { stage: "QUALIFY", committee: [], engagementScore: 0, daysSinceActivity: 90 },
      { stage: "PROPOSE", amount: 5_000_000_00, lifecycle: "AT_RISK" },
    ];
    for (const c of cases) {
      const v = view(c);
      const start = v.waterfall[0]!.points;
      const drops = v.waterfall.filter((r) => r.kind === "drop").reduce((n, r) => n + r.points, 0);
      expect(start + drops).toBe(v.score);
      for (const r of v.waterfall) {
        expect(r.from).toBeGreaterThanOrEqual(0);
        expect(r.to).toBeLessThanOrEqual(100);
        expect(r.to).toBeGreaterThanOrEqual(r.from);
      }
    }
  });

  it("has a text equivalent for screen readers", () => {
    expect(view().waterfallText).toBe("Stage 75, committee minus 9, engagement minus 8, score 58");
  });
});

describe("grade scale title", () => {
  const full = [
    member("ECONOMIC_BUYER", true),
    member("CHAMPION"),
    member("TECHNICAL_BUYER"),
    member("PROCUREMENT"),
  ];
  it("says how many points to the next grade", () => {
    expect(view().gradeNote).toBe("17 points to Platinum");
    expect(view({ stage: "PROPOSE" }).gradeNote).toBe("16 points to Gold"); // 39 Silver
    expect(view({ stage: "QUALIFY" }).gradeNote).toBe("27 points to Silver"); // 8 Bronze
  });

  it("says 1 point in the singular", () => {
    // 75 x 0.88 x 0.82 = 54.12 -> 54 Silver, one short of Gold
    expect(view({ engagementScore: 40 }).gradeNote).toBe("1 point to Gold");
  });

  it("names the missing rule when the score is high enough but the rule is not met", () => {
    expect(
      view({ committee: [...full.slice(1), member("ECONOMIC_BUYER")], engagementScore: 100 })
        .gradeNote,
    ).toBe("Needs the economic buyer engaged for Platinum");
    // 75 x 0.88 (economic + technical + procurement = 0.7) x 1.0 = 66, no champion
    expect(
      view({
        committee: [member("ECONOMIC_BUYER"), member("TECHNICAL_BUYER"), member("PROCUREMENT")],
        engagementScore: 100,
      }).gradeNote,
    ).toBe("Needs a champion for Gold");
  });

  it("says Top grade at Platinum", () => {
    expect(view({ committee: full, engagementScore: 100 }).gradeNote).toBe("Top grade");
  });

  it("says why when the grade was lowered for no activity", () => {
    const lowered = {
      ...computeScore(example),
      grade: "SILVER" as const,
      downgradedFrom: "GOLD" as const,
    };
    expect(gradeNoteFor(lowered, { ...example, daysSinceActivity: 45 })).toBe(
      "Lowered one grade: no activity for 45 days",
    );
  });

  it("an explanation stored before the note existed still gets a points-based note", () => {
    const old = computeScore(example);
    delete old.gradeNote;
    expect(toScoreView(old, [], NOW).gradeNote).toBe("17 points to Platinum");
  });
});

describe("next best actions with the points each would add", () => {
  it("shows at most three, biggest gain first", () => {
    const v = view({
      committee: [],
      budgetConfirmed: false,
      competitorPresent: true,
      engagementScore: 0,
      daysSinceActivity: 20,
    });
    expect(v.actions).toHaveLength(3);
    const gains = v.actions.map((a) => a.gain);
    expect([...gains].sort((a, b) => b - a)).toEqual(gains);
  });

  it("the worked example: a technical stakeholder adds 5, procurement adds 3", () => {
    expect(view().actions).toEqual([
      { label: "Add a technical stakeholder", gain: 5, target: "committee" },
      { label: "Bring procurement into the deal", gain: 3, target: "committee" },
    ]);
  });

  it("confirming the budget is an edit of the deal; logging activity opens the activity form", () => {
    const v = view({ budgetConfirmed: false, daysSinceActivity: 20 });
    const byLabel = Object.fromEntries(v.actions.map((a) => [a.label, a]));
    expect(byLabel["Confirm budget owner"]).toMatchObject({ target: "edit" });
    expect(byLabel["Log a call or meeting this week"]).toMatchObject({ target: "activity" });
    // 75 x .88 x .88 x .5 x .7 = 20; with budget 29 (+9); with recency 1.0 41 (+21)
    expect(byLabel["Log a call or meeting this week"]!.gain).toBe(21);
    expect(byLabel["Confirm budget owner"]!.gain).toBe(9);
  });
});

describe("score history and the change chip", () => {
  const at = (iso: string, score: number) => ({ at: new Date(iso), score, grade: "GOLD" as const });

  it("returns the history oldest first for the sparkline", () => {
    const v = view({}, [
      at("2026-11-18T08:00:00Z", 54),
      at("2026-11-10T08:00:00Z", 41),
      at("2026-11-20T09:00:00Z", 58),
    ]);
    expect(v.history.map((h) => h.score)).toEqual([41, 54, 58]);
  });

  it("shows the change against the score a day ago", () => {
    const v = view({}, [
      at("2026-11-10T08:00:00Z", 41),
      at("2026-11-18T08:00:00Z", 54),
      at("2026-11-20T09:00:00Z", 58),
    ]);
    expect(v.change).toBe(4); // 54 was the score 24 hours before NOW
  });

  it("has no change chip with a single point, or when nothing moved since yesterday", () => {
    expect(view({}, [at("2026-11-20T09:00:00Z", 58)]).change).toBeNull();
    expect(view({}, []).change).toBeNull();
    expect(
      view({}, [at("2026-11-01T09:00:00Z", 50), at("2026-11-02T09:00:00Z", 58)]).change,
    ).toBeNull();
  });
});
