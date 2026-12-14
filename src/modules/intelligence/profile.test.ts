import type { CommitteeRole } from "@prisma/client";
import { describe, expect, it } from "vitest";

import { PACKS } from "@/modules/industry/packs";
import { scoringProfileFor } from "@/modules/industry/service";

import { computeScore, gradeFor, gradeNoteFor } from "./service";
import { FULL_SCORING, OPTIONAL_FACTORS, type ScoreInput, type ScoringProfile } from "./types";

// E22-07 (ADR-011): a scoring profile leaves out the factors an organisation's work does not
// have. With nothing left out the score is the scoring spec's formula, number for number.
const member = (role: CommitteeRole, engaged = false) => ({ role, engaged });

/** The spec's worked example: Negotiate, committee 0.7, engagement 60 gives 58 / GOLD. */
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
const without = (...off: ScoringProfile["off"]): ScoringProfile => ({ off });
const score = (over: Partial<ScoreInput>) => computeScore({ ...example, ...over });

describe("the B2B formula is untouched", () => {
  it("the worked example is 58 / GOLD with no profile and with the full profile", () => {
    const plain = computeScore(example);
    const full = computeScore({ ...example, profile: FULL_SCORING });
    expect(plain.score).toBe(58);
    expect(plain.grade).toBe("GOLD");
    expect(full).toEqual(plain);
    expect(plain.factors.map((f) => f.key)).toEqual([
      "stage",
      "committee",
      "engagement",
      "recency",
      "size",
      "health",
      "competitor",
      "budget",
    ]);
  });

  it("the B2B pack with every feature on leaves nothing out", () => {
    expect(scoringProfileFor("b2b", [])).toEqual(FULL_SCORING);
    expect(scoringProfileFor(null, null)).toEqual(FULL_SCORING);
    expect(scoringProfileFor("nope", undefined)).toEqual(FULL_SCORING);
  });
});

describe("a factor left out", () => {
  it("multiplies by 1 and is not listed: the example without the committee is 66", () => {
    // 100 x 0.75 x 0.88 = 66
    const out = score({ profile: without("committee") });
    expect(out.score).toBe(66);
    expect(out.factors.map((f) => f.key)).not.toContain("committee");
    expect(out.factors).toHaveLength(7);
  });

  it("no longer holds the score down, whatever the deal says", () => {
    expect(score({ budgetConfirmed: false }).score).toBe(41);
    expect(score({ budgetConfirmed: false, profile: without("budget") }).score).toBe(58);
    expect(score({ competitorPresent: true }).score).toBe(49);
    expect(score({ competitorPresent: true, profile: without("competitor") }).score).toBe(58);
    expect(score({ lifecycle: "AT_RISK" }).score).toBeLessThan(58);
    expect(score({ lifecycle: "AT_RISK", profile: without("health") }).score).toBe(58);
    expect(score({ amount: 1 }).score).toBeLessThan(58);
    expect(score({ amount: 1, profile: without("size") }).score).toBe(58);
  });

  it("is never suggested as a next step", () => {
    const full = score({ committee: [], budgetConfirmed: false });
    expect(full.nextBestActions).toContain("Confirm budget owner");
    expect(full.actions?.some((a) => a.target === "committee")).toBe(true);

    const lean = score({
      committee: [],
      budgetConfirmed: false,
      profile: without("committee", "budget"),
    });
    expect(lean.nextBestActions).not.toContain("Confirm budget owner");
    expect(lean.actions?.some((a) => a.target === "committee")).toBe(false);
  });

  it("leaves stage, engagement and recency in every profile", () => {
    const out = score({ profile: { off: [...OPTIONAL_FACTORS] } });
    expect(out.factors.map((f) => f.key)).toEqual(["stage", "engagement", "recency"]);
    // 100 x 0.75 x 0.88 = 66
    expect(out.score).toBe(66);
  });
});

describe("grades under a profile", () => {
  it("still need a champion for Gold and an engaged buyer with budget for Platinum by default", () => {
    expect(gradeFor(60, { committee: [], budgetConfirmed: true })).toBe("SILVER");
    expect(gradeFor(80, { committee: [member("CHAMPION")], budgetConfirmed: true })).toBe("GOLD");
  });

  it("drop the committee part of a rule when the committee is left out", () => {
    const profile = without("committee");
    expect(gradeFor(60, { committee: [], budgetConfirmed: false, profile })).toBe("GOLD");
    expect(gradeFor(80, { committee: [], budgetConfirmed: true, profile })).toBe("PLATINUM");
    // Budget is still part of Platinum while the budget factor applies.
    expect(gradeFor(80, { committee: [], budgetConfirmed: false, profile })).toBe("GOLD");
  });

  it("drop the budget part of Platinum when budget is left out", () => {
    const facts = {
      committee: [member("ECONOMIC_BUYER", true), member("CHAMPION")],
      budgetConfirmed: false,
    };
    expect(gradeFor(80, facts)).toBe("GOLD");
    expect(gradeFor(80, { ...facts, profile: without("budget") })).toBe("PLATINUM");
  });

  it("grade by score alone when neither applies, and still drop a level after 30 quiet days", () => {
    const profile = without("committee", "budget");
    const facts = { committee: [], budgetConfirmed: false, profile };
    expect(gradeFor(80, facts)).toBe("PLATINUM");
    expect(gradeFor(80, facts, 31)).toBe("GOLD");
    expect(gradeFor(20, facts)).toBe("BRONZE");
  });

  it("the note asks only for what the organisation uses", () => {
    const base = { committee: [], budgetConfirmed: false, daysSinceActivity: 0 };
    expect(gradeNoteFor({ score: 80, grade: "GOLD" }, base)).toBe(
      "Needs the economic buyer engaged and budget confirmed for Platinum",
    );
    expect(
      gradeNoteFor({ score: 80, grade: "GOLD" }, { ...base, profile: without("committee") }),
    ).toBe("Needs budget confirmed for Platinum");
    expect(
      gradeNoteFor({ score: 80, grade: "GOLD" }, { ...base, profile: without("budget") }),
    ).toBe("Needs the economic buyer engaged for Platinum");
    expect(
      gradeNoteFor({ score: 66, grade: "GOLD" }, { ...base, profile: without("committee") }),
    ).toBe("9 points to Platinum");
  });

  it("the example without the committee is Gold on its score, with points to Platinum", () => {
    const out = score({ committee: [], profile: without("committee") });
    expect(out.score).toBe(66);
    expect(out.grade).toBe("GOLD");
    expect(out.gradeNote).toBe("9 points to Platinum");
  });
});

describe("scoringProfileFor", () => {
  it("leaves out the factor of a feature the organisation switched off", () => {
    expect(scoringProfileFor("b2b", ["buyingCommittee"])).toEqual({ off: ["committee"] });
    expect(scoringProfileFor("b2b", ["competitors", "forecast"])).toEqual({ off: ["competitor"] });
  });

  it("adds what the pack says does not apply, in a fixed order, each once", () => {
    // The church pack has no buying committee or competitors, and no budget or deal size.
    const church = PACKS.find((p) => p.key === "church")!;
    expect(scoringProfileFor("church", church.disabledFeatures)).toEqual({
      off: ["committee", "size", "competitor", "budget"],
    });
    // Switching the committee back on brings its factor back; the pack's own stay out.
    expect(scoringProfileFor("church", [])).toEqual({ off: ["size", "budget"] });
  });

  it("ignores feature keys it does not know", () => {
    expect(scoringProfileFor("b2b", ["robots"])).toEqual(FULL_SCORING);
  });

  it("every pack names only factors that may be left out", () => {
    for (const pack of PACKS) {
      for (const f of pack.scoringOff ?? []) expect(OPTIONAL_FACTORS, pack.key).toContain(f);
    }
    expect(PACKS.find((p) => p.key === "b2b")!.scoringOff ?? []).toEqual([]);
  });
});
