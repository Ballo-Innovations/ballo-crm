import { describe, expect, it } from "vitest";

import { quarterLeaderboard } from "./service";

const rep = (ownerId: string, won: number, weightedPipeline = 0) => ({
  rank: 0,
  ownerId,
  owner: ownerId,
  won,
  wonCount: 1,
  openCount: 1,
  weightedPipeline,
  winRate: 0.5,
});

describe("quarterLeaderboard", () => {
  it("ranks by won this quarter, not won over all time", () => {
    const { leaders } = quarterLeaderboard([rep("a", 900), rep("b", 100)], {
      a: { closed: 10, target: null, attainment: null },
      b: { closed: 50, target: null, attainment: null },
    });
    expect(leaders.map((l) => [l.ownerId, l.rank, l.quarterWon])).toEqual([
      ["b", 1, 50],
      ["a", 2, 10],
    ]);
  });

  it("breaks a tie on all-time won, then weighted pipeline", () => {
    const { leaders } = quarterLeaderboard([rep("a", 100, 5), rep("b", 100, 9), rep("c", 300)], {});
    expect(leaders.map((l) => l.ownerId)).toEqual(["c", "b", "a"]);
  });

  it("without any target, bars compare reps with the quarter's top seller", () => {
    const { leaders, anyTarget } = quarterLeaderboard([rep("a", 0), rep("b", 0)], {
      a: { closed: 40, target: null, attainment: null },
      b: { closed: 10, target: null, attainment: null },
    });
    expect(anyTarget).toBe(false);
    expect(leaders.map((l) => l.bar)).toEqual([1, 0.25]);
  });

  it("with targets, bars show progress to each rep's target, capped at full, and empty without one", () => {
    const { leaders, anyTarget } = quarterLeaderboard([rep("a", 0), rep("b", 0), rep("c", 0)], {
      a: { closed: 150, target: 100, attainment: 1.5 },
      b: { closed: 25, target: 100, attainment: 0.25 },
      c: { closed: 5, target: null, attainment: null },
    });
    expect(anyTarget).toBe(true);
    expect(leaders.map((l) => [l.ownerId, l.bar])).toEqual([
      ["a", 1],
      ["b", 0.25],
      ["c", 0],
    ]);
  });

  it("handles an empty team and a quarter with nothing won", () => {
    expect(quarterLeaderboard([], undefined)).toEqual({ leaders: [], anyTarget: false });
    expect(quarterLeaderboard([rep("a", 0)], undefined).leaders[0]!.bar).toBe(0);
  });
});
