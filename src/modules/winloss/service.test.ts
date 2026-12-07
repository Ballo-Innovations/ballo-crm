import { describe, expect, it } from "vitest";

import { acceptWinLoss, winLoss, winLossPrompt, type ClosedDeal } from "./service";

// E21-10: why deals are won and lost, from the organisation's own closed deals, by rules.
const words = { deals: "deals", group: "sector" };
const deal = (o: Partial<ClosedDeal>): ClosedDeal => ({
  won: false,
  group: "Retail",
  source: "Website",
  days: 30,
  engagements: 0,
  lostReason: null,
  stageDays: {},
  ...o,
});

// 12 closed: Retail 4 of 5 won, Banking 1 of 5, Mining 1 of 2 (too few to compare).
const deals: ClosedDeal[] = [
  ...[1, 2, 3, 4].map(() =>
    deal({ won: true, group: "Retail", engagements: 3, days: 20, stageDays: { Proposal: 5 } }),
  ),
  deal({ group: "Retail", lostReason: "Price", days: 60, stageDays: { Proposal: 30 } }),
  deal({ won: true, group: "Banking", source: "Referral", engagements: 2, days: 40 }),
  ...[1, 2, 3, 4].map((i) =>
    deal({
      group: "Banking",
      source: "Referral",
      lostReason: i < 4 ? "Price" : "Timing",
      days: 50,
      stageDays: { Proposal: 20, Qualify: 4 },
    }),
  ),
  deal({ won: true, group: "Mining", engagements: 4, days: 30 }),
  deal({ group: "Mining", lostReason: "No budget", days: 40, stageDays: { Qualify: 10 } }),
];

describe("win and loss insights (E21-10)", () => {
  it("says nothing until there are 10 closed deals, and how many more are needed", () => {
    expect(winLoss(deals.slice(0, 7), words)).toEqual({ enough: false, closed: 7, needed: 3 });
  });

  it("works out the rates, groups and sources with enough deals", () => {
    const w = winLoss(deals, words);
    if (!w.enough) throw new Error("expected enough");
    expect(w.overall).toMatchObject({ won: 6, closed: 12, rate: 0.5 });
    expect(w.groups.map((g) => [g.name, g.won, g.closed])).toEqual([
      ["Retail", 4, 5],
      ["Banking", 1, 5],
    ]);
    expect(w.sources.map((s) => s.name)).toEqual(["Website", "Referral"]);
  });

  it("engagement, time to close, the stage where lost deals stall, and loss reasons", () => {
    const w = winLoss(deals, words);
    if (!w.enough) throw new Error("expected enough");
    expect(w.engagement?.engaged).toMatchObject({ won: 6, closed: 6, rate: 1 });
    expect(w.engagement?.quiet).toMatchObject({ won: 0, closed: 6 });
    expect(w.days).toEqual({ won: 25, lost: 50 });
    expect(w.stall).toEqual({ stage: "Proposal", lostDays: 18, wonDays: 5 });
    expect(w.lossReasons[0]).toEqual({ reason: "Price", count: 4 });
  });

  it("states each finding in plain words", () => {
    const w = winLoss(deals, words);
    if (!w.enough) throw new Error("expected enough");
    expect(w.findings).toEqual([
      "You won 6 of 12 closed deals (50%).",
      "Retail wins most often, 80% (4 of 5); Banking least, 20% (1 of 5).",
      "Deals from Website win 71% (5 of 7).",
      "With 2 or more calls, visits or messages, 100% are won; with fewer, 0%.",
      "Won deals closed in 25 days on average; lost ones took 50.",
      "Lost deals sat longest in Proposal, 18 days on average against 5 for won ones.",
      "The most common reason for losing is Price (4 of 6).",
    ]);
  });

  it("keeps Brutus's wording only when it sticks to the findings", () => {
    const w = winLoss(deals, words);
    if (!w.enough) throw new Error("expected enough");
    expect(
      acceptWinLoss("You win 80% in Retail but only 20% in Banking. Price lost 4 of 6.", w.findings)
        .ok,
    ).toBe(true);
    expect(acceptWinLoss("You win 95% in Retail.", w.findings).ok).toBe(false);
    expect(winLossPrompt(w.findings, "Church")).toContain("- You won 6 of 12 closed deals (50%).");
  });
});
