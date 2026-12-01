import type { Lifecycle } from "@prisma/client";
import { describe, expect, it } from "vitest";

import { accountHealth, computeScore, isOpenEscalation } from "./service";

// E2-06: account health roll-up. Scoring spec, "Account-level roll-ups":
//   Account health = lifecycle x (1 - open escalations x 0.1)
// with the lifecycle values from the Inputs table (Active 1.0, Onboarding 0.9, Prospect 0.8,
// At-risk 0.5).

describe("accountHealth = lifecycle x (1 - open escalations x 0.1)", () => {
  it.each<[Lifecycle, number, number]>([
    ["ACTIVE", 0, 1],
    ["ONBOARDING", 0, 0.9],
    ["PROSPECT", 0, 0.8],
    ["AT_RISK", 0, 0.5],
    ["ACTIVE", 1, 0.9],
    ["ACTIVE", 3, 0.7],
    ["ONBOARDING", 2, 0.72],
    ["PROSPECT", 1, 0.72],
    ["AT_RISK", 2, 0.4],
    ["ACTIVE", 10, 0], // ten open escalations take it to zero
    ["ACTIVE", 14, 0], // and never below
  ])("%s with %i open escalations -> %f", (lifecycle, open, expected) => {
    expect(accountHealth(lifecycle, open)).toBe(expected);
  });

  it("treats a negative or fractional count as a whole number from 0", () => {
    expect(accountHealth("ACTIVE", -2)).toBe(1);
    expect(accountHealth("ACTIVE", 1.9)).toBe(0.9);
  });
});

describe("isOpenEscalation", () => {
  it("is true only for an event marked as an open escalation", () => {
    expect(isOpenEscalation({ escalation: "OPEN" })).toBe(true);
    expect(isOpenEscalation({ escalation: "RESOLVED" })).toBe(false);
    expect(isOpenEscalation({ source: "lead-intake" })).toBe(false);
    expect(isOpenEscalation(null)).toBe(false);
    expect(isOpenEscalation("OPEN")).toBe(false);
    expect(isOpenEscalation(["OPEN"])).toBe(false);
  });
});

describe("the opportunity score uses the rolled-up health", () => {
  const base = {
    stage: "NEGOTIATE" as const,
    amount: 100_00,
    committee: [
      { role: "ECONOMIC_BUYER" as const, engaged: true },
      { role: "CHAMPION" as const, engaged: true },
      { role: "TECHNICAL_BUYER" as const, engaged: true },
      { role: "PROCUREMENT" as const, engaged: true },
    ],
    engagementScore: 100,
    daysSinceActivity: 0,
    sectorMedianAmount: null,
    lifecycle: "ACTIVE" as const,
    competitorPresent: false,
    budgetConfirmed: true,
  };

  it("one open escalation on an active account takes 75 down to 68 and says why", () => {
    expect(computeScore(base).score).toBe(75);
    const out = computeScore({
      ...base,
      healthScore: accountHealth("ACTIVE", 1),
      openEscalations: 1,
    });
    expect(out.score).toBe(68); // 75 x 0.9 = 67.5
    const health = out.factors.find((f) => f.key === "health")!;
    expect(health).toMatchObject({
      value: 0.9,
      impact: "+",
      label: "Account health: Active, 1 open escalation",
    });
  });

  it("three open escalations hold the score down and ask for them to be resolved", () => {
    const out = computeScore({
      ...base,
      healthScore: accountHealth("ACTIVE", 3),
      openEscalations: 3,
    });
    const health = out.factors.find((f) => f.key === "health")!;
    expect(health).toMatchObject({
      value: 0.7,
      impact: "-",
      label: "Account health: Active, 3 open escalations",
    });
    expect(out.nextBestActions).toContain("Resolve the account's open issues");
  });
});
