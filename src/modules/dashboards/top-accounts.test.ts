import type { Grade } from "@prisma/client";

import type { DefaultStage as Stage } from "@/modules/pipeline/types";
import { describe, expect, it } from "vitest";

import { topAccountsByArr, tourWinRates } from "./service";

// E6-04: top accounts by ARR with the grade of their biggest open deal, and the win rate of
// deals with a data-centre tour against deals without (dashboards spec, items 4 and 6).

const NOW = new Date("2026-11-20T08:00:00Z");
const sub = (annualValue: number, active = true) => ({
  annualValue,
  startDate: new Date("2025-01-01T00:00:00Z"),
  endDate: null,
  active,
});
const deal = (name: string, amount: number, stage: Stage, grade: Grade, score = 50) => ({
  id: name,
  name,
  amount,
  stage,
  grade,
  score,
});

describe("topAccountsByArr", () => {
  const accounts = [
    { id: "a", name: "Alpha", sector: "MINING" as const, subscriptions: [sub(300)], deals: [] },
    {
      id: "b",
      name: "Beta",
      sector: "BANKING" as const,
      subscriptions: [sub(500), sub(100), sub(999, false)],
      deals: [
        deal("small", 10, "NEGOTIATE", "PLATINUM"),
        deal("big", 90, "PROPOSE", "SILVER", 41),
        deal("won", 500, "CLOSED_WON", "GOLD"),
      ],
    },
    { id: "c", name: "Gamma", sector: "RETAIL" as const, subscriptions: [], deals: [] },
  ];

  it("ranks by active ARR, highest first, and leaves out accounts with none", () => {
    const top = topAccountsByArr(accounts, NOW);
    expect(top.map((a) => [a.rank, a.name, a.arr])).toEqual([
      [1, "Beta", 600],
      [2, "Alpha", 300],
    ]);
  });

  it("carries the grade of the account's biggest open deal, by amount", () => {
    const [beta, alpha] = topAccountsByArr(accounts, NOW);
    expect(beta!.biggestDeal).toEqual({
      id: "big",
      name: "big",
      grade: "SILVER",
      score: 41,
      amount: 90,
    });
    expect(alpha!.biggestDeal).toBeNull();
  });

  it("keeps the top 10 by default, or the number asked for", () => {
    const many = Array.from({ length: 14 }, (_, i) => ({
      id: `x${i}`,
      name: `Account ${String(i).padStart(2, "0")}`,
      sector: "NGO" as const,
      subscriptions: [sub(100 + i)],
      deals: [],
    }));
    expect(topAccountsByArr(many, NOW)).toHaveLength(10);
    expect(topAccountsByArr(many, NOW)[0]!.name).toBe("Account 13");
    expect(topAccountsByArr(many, NOW, 3)).toHaveLength(3);
  });

  it("breaks a tie on ARR by name", () => {
    const tied = topAccountsByArr(
      [
        { id: "2", name: "Zed", sector: "NGO" as const, subscriptions: [sub(5)], deals: [] },
        { id: "1", name: "Abe", sector: "NGO" as const, subscriptions: [sub(5)], deals: [] },
      ],
      NOW,
    );
    expect(tied.map((a) => a.name)).toEqual(["Abe", "Zed"]);
  });
});

describe("tourWinRates", () => {
  const closed = (accountId: string, stage: Stage) => ({ accountId, stage });

  it("splits closed deals by whether their account attended a data-centre tour", () => {
    const out = tourWinRates(
      [
        closed("t", "CLOSED_WON"),
        closed("t", "CLOSED_WON"),
        closed("t", "CLOSED_WON"),
        closed("t", "CLOSED_LOST"),
        closed("p", "CLOSED_WON"),
        closed("p", "CLOSED_LOST"),
        closed("p", "CLOSED_LOST"),
        closed("p", "CLOSED_LOST"),
        closed("t", "NEGOTIATE"), // open deals are not in a win rate
        closed("p", "QUALIFY"),
      ],
      new Set(["t"]),
    );
    expect(out.withTour).toEqual({ won: 3, lost: 1, rate: 0.75 });
    expect(out.withoutTour).toEqual({ won: 1, lost: 3, rate: 0.25 });
    expect(out.multiple).toBe(3);
  });

  it("has no rate for a side with no closed deals, and no multiple without both", () => {
    const out = tourWinRates([closed("t", "CLOSED_WON")], new Set(["t"]));
    expect(out.withTour).toEqual({ won: 1, lost: 0, rate: 1 });
    expect(out.withoutTour).toEqual({ won: 0, lost: 0, rate: null });
    expect(out.multiple).toBeNull();
  });

  it("has no multiple when nobody without a tour has won", () => {
    const out = tourWinRates(
      [closed("t", "CLOSED_WON"), closed("p", "CLOSED_LOST")],
      new Set(["t"]),
    );
    expect(out.withoutTour.rate).toBe(0);
    expect(out.multiple).toBeNull();
  });

  it("rounds the multiple to one decimal", () => {
    const out = tourWinRates(
      [
        closed("t", "CLOSED_WON"),
        closed("t", "CLOSED_WON"),
        closed("t", "CLOSED_LOST"),
        closed("p", "CLOSED_WON"),
        closed("p", "CLOSED_LOST"),
        closed("p", "CLOSED_LOST"),
      ],
      new Set(["t"]),
    );
    expect(out.multiple).toBe(2); // 0.667 / 0.333
  });
});
