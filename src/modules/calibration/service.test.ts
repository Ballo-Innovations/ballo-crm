import type { Grade } from "@prisma/client";
import { describe, expect, it } from "vitest";

import {
  MIN_DEALS,
  bandOf,
  byBand,
  byFactor,
  byGrade,
  pct,
  scoreAtClose,
  scoredFactors,
  type ClosedDeal,
} from "./service";

const t = (iso: string) => new Date(`${iso}T00:00:00Z`);

describe("the score at close (E16-07)", () => {
  const history = [
    { score: 30, grade: "BRONZE" as Grade, at: t("2026-01-01") },
    { score: 62, grade: "GOLD" as Grade, at: t("2026-02-01") },
    // Closing rescores the deal at the closed stage: that row is not the score at close.
    { score: 100, grade: "PLATINUM" as Grade, at: t("2026-03-01") },
  ];

  it("is the last score stored before the deal closed", () => {
    expect(scoreAtClose(history, t("2026-03-01"))?.score).toBe(62);
    expect(scoreAtClose([...history].reverse(), t("2026-02-15"))?.score).toBe(62);
  });

  it("is the first stored score for a deal scored only after it closed", () => {
    expect(scoreAtClose(history, t("2025-12-01"))?.score).toBe(30);
  });

  it("is the latest stored score when the close time is unknown, and none without history", () => {
    expect(scoreAtClose(history, null)?.score).toBe(100);
    expect(scoreAtClose([], t("2026-01-01"))).toBeNull();
  });
});

const deal = (
  won: boolean,
  score: number,
  grade: Grade,
  factors: Partial<ClosedDeal["factors"]> = {},
): ClosedDeal => ({
  won,
  score,
  grade,
  factors: { budget: false, competitor: false, committee: false, ...factors },
});
const many = (n: number, make: (i: number) => ClosedDeal) =>
  Array.from({ length: n }, (_, i) => make(i));

describe("win rate by grade and band beside the implied chance", () => {
  // 20 Gold deals scored 60: 15 won. 5 Silver deals: too few. No Platinum.
  const deals = [
    ...many(20, (i) => deal(i < 15, 60, "GOLD")),
    ...many(5, (i) => deal(i < 1, 40, "SILVER")),
  ];

  it("gives won over closed and the mean score over 100, best grade first", () => {
    const rows = byGrade(deals);
    expect(rows.map((r) => r.label)).toEqual(["Platinum", "Gold", "Silver", "Bronze"]);
    expect(rows[1]).toEqual({
      label: "Gold",
      closed: 20,
      won: 15,
      winRate: 0.75,
      implied: 0.6,
      tooFew: false,
    });
  });

  it("marks a row with fewer than 20 closed deals as too few to judge", () => {
    const rows = byGrade(deals);
    expect(MIN_DEALS).toBe(20);
    expect(rows[2]).toMatchObject({ closed: 5, tooFew: true });
    expect(rows[0]).toMatchObject({ closed: 0, winRate: null, implied: null, tooFew: true });
  });

  it("bands scores 20 points wide, highest first, 100 in the top band", () => {
    expect(bandOf(0)).toBe("0 to 19");
    expect(bandOf(19.6)).toBe("20 to 39");
    expect(bandOf(79)).toBe("60 to 79");
    expect(bandOf(100)).toBe("80 to 100");
    expect(bandOf(140)).toBe("80 to 100");
    const bands = byBand(deals);
    expect(bands.map((b) => b.label)).toEqual([
      "80 to 100",
      "60 to 79",
      "40 to 59",
      "20 to 39",
      "0 to 19",
    ]);
    expect(bands[1]).toMatchObject({ closed: 20, won: 15, winRate: 0.75 });
    expect(bands[2]).toMatchObject({ closed: 5, won: 1, tooFew: true });
  });
});

describe("win rate with and without each factor", () => {
  it("splits closed deals by each factor on their record", () => {
    const deals = [
      ...many(20, (i) => deal(i < 16, 70, "GOLD", { budget: true })),
      ...many(20, (i) => deal(i < 4, 30, "BRONZE", { competitor: true })),
    ];
    const [budget, competitor, committee] = byFactor(deals);
    expect(budget).toMatchObject({ key: "budget", label: "Budget confirmed" });
    expect(budget!.with).toMatchObject({ closed: 20, won: 16, winRate: 0.8 });
    expect(budget!.without).toMatchObject({ closed: 20, won: 4, winRate: 0.2 });
    expect(competitor!.with.winRate).toBe(0.2);
    expect(committee!.with).toMatchObject({ closed: 0, tooFew: true });
    expect(committee!.without.closed).toBe(40);
  });

  it("shows rates as whole percentages, or a dash", () => {
    expect(pct(0.756)).toBe("76%");
    expect(pct(null)).toBe("-");
  });
});

// Page review: the report shows only the factors the organisation scores, so a competitor row
// is gone while competitors are switched off (E20-06, E22-07).
describe("factors the organisation scores", () => {
  const rows = byFactor([deal(true, 70, "GOLD", { competitor: true })]);
  const keys = (r: readonly { key: string }[]) => r.map((f) => f.key);

  it("leaves out a factor the pack or a switched-off feature takes out of the score", () => {
    expect(keys(scoredFactors(rows, ["competitor"]))).toEqual(["budget", "committee"]);
    expect(keys(scoredFactors(rows, ["committee", "size", "competitor"]))).toEqual(["budget"]);
  });

  it("keeps every factor when the score uses them all", () => {
    expect(keys(scoredFactors(rows, []))).toEqual(["budget", "competitor", "committee"]);
  });
});
