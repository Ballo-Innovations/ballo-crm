import { describe, expect, it } from "vitest";

import { boardToQuery, buildBoard, moveOnBoard, parseBoardParams, stageStep } from "./service";
import type { BoardCard } from "./types";

// E1-04, from the design system's "Pipeline board" section and the scoring spec's stages.

const card = (id: string, stage: BoardCard["stage"], amount: number): BoardCard => ({
  id,
  name: `Deal ${id}`,
  account: "Kafue Foods",
  stage,
  amount,
  weightedValue: 0,
  grade: "BRONZE",
  score: 0,
  ownerId: "u1",
});

describe("parseBoardParams", () => {
  it("reads owner, grade and sector lists and the search, dropping unknown values", () => {
    expect(
      parseBoardParams({ q: " fibre ", owner: "u1,u2", grade: "GOLD,SHINY", sector: ["MINING"] }),
    ).toEqual({ q: "fibre", owner: ["u1", "u2"], grade: ["GOLD"], sector: ["MINING"] });
  });

  it("round trips through the URL, leaving out what is empty", () => {
    const p = parseBoardParams({ owner: "u1", grade: "GOLD,SILVER" });
    expect(boardToQuery(p)).toEqual({ owner: "u1", grade: "GOLD,SILVER" });
    expect(parseBoardParams(boardToQuery(p))).toEqual(p);
    expect(boardToQuery(parseBoardParams({}))).toEqual({});
  });
});

describe("buildBoard", () => {
  const board = buildBoard([
    card("a", "QUALIFY", 100_00),
    card("c", "PROPOSE", 100_00),
    card("b", "PROPOSE", 200_00),
    card("d", "CLOSED_WON", 999_00),
  ]);

  it("has the four open stages in order, never Won or Lost", () => {
    expect(board.map((c) => c.stage)).toEqual(["QUALIFY", "DISCOVER", "PROPOSE", "NEGOTIATE"]);
  });

  it("counts and totals each column", () => {
    const propose = board[2];
    expect(propose).toMatchObject({ count: 2, total: 300_00 });
    expect(board[1]).toMatchObject({ count: 0, total: 0, weighted: 0 });
  });

  // The scoring spec's weighted_value (amount x p_stage x score modifier) is what the scoring
  // engine stores on each deal; the column adds those up, so it matches the deal and the
  // dashboard. It used to recompute amount x p_stage, which disagreed once a deal was scored.
  it("adds up the deals' scored weighted values for the column's weighted total", () => {
    const scored = buildBoard([
      { ...card("a", "DISCOVER", 450_000_00), weightedValue: 92_700_00 },
      { ...card("b", "DISCOVER", 100_000_00), weightedValue: 21_000_00 },
    ]);
    expect(scored[1].weighted).toBe(113_700_00);
  });

  it("gives each column its share of the open pipeline value", () => {
    expect(board.map((c) => c.share)).toEqual([0.25, 0, 0.75, 0]);
  });

  it("puts the biggest deals at the top of a column", () => {
    expect(board[2].cards.map((c) => c.id)).toEqual(["b", "c"]);
  });

  it("has no share when the board is empty", () => {
    expect(buildBoard([]).every((c) => c.share === 0 && c.count === 0)).toBe(true);
  });
});

describe("stageStep (arrow keys)", () => {
  it("moves one open stage at a time and stops at the ends", () => {
    expect(stageStep("QUALIFY", 1)).toBe("DISCOVER");
    expect(stageStep("NEGOTIATE", -1)).toBe("PROPOSE");
    expect(stageStep("QUALIFY", -1)).toBeNull();
    expect(stageStep("NEGOTIATE", 1)).toBeNull();
  });
});

describe("moveOnBoard (before the server answers)", () => {
  it("moves the card and reweights it", () => {
    const rows = moveOnBoard(
      [card("a", "QUALIFY", 100_00), card("b", "QUALIFY", 50_00)],
      "a",
      "NEGOTIATE",
    );
    expect(rows[0]).toMatchObject({ stage: "NEGOTIATE", weightedValue: 75_00 });
    expect(rows[1].stage).toBe("QUALIFY");
  });

  it("drops a closed deal off the board", () => {
    expect(moveOnBoard([card("a", "QUALIFY", 1)], "a", "CLOSED_WON")).toEqual([]);
  });
});
