import { describe, expect, it } from "vitest";

import { rollUp, scorecards, type PerfInput } from "./performance";

const NOW = new Date("2031-02-20T10:00:00Z");
const PERIOD = { start: new Date("2031-01-01T00:00:00Z"), end: new Date("2031-04-01T00:00:00Z") };
const d = (iso: string) => new Date(`${iso}T09:00:00Z`);

const input: PerfInput = {
  people: [
    { id: "a", name: "Ama" },
    { id: "b", name: "Bwalya" },
  ],
  deals: [
    // a: won 2 in the period (cycle 30 and 10 days), lost 1, one open stale, one open fresh
    {
      ownerId: "a",
      stage: "CLOSED_WON",
      amount: 300,
      weightedValue: 300,
      createdAt: d("2031-01-01"),
      wonAt: d("2031-01-31"),
      closeDate: d("2031-01-31"),
      lastActivityAt: d("2031-01-31"),
    },
    {
      ownerId: "a",
      stage: "CLOSED_WON",
      amount: 100,
      weightedValue: 100,
      createdAt: d("2031-02-01"),
      wonAt: d("2031-02-11"),
      closeDate: d("2031-02-11"),
      lastActivityAt: d("2031-02-11"),
    },
    {
      ownerId: "a",
      stage: "CLOSED_LOST",
      amount: 50,
      weightedValue: 0,
      createdAt: d("2031-01-05"),
      wonAt: null,
      closeDate: d("2031-02-01"),
      lastActivityAt: d("2031-02-01"),
    },
    {
      ownerId: "a",
      stage: "NEGOTIATE",
      amount: 200,
      weightedValue: 120,
      createdAt: d("2031-01-05"),
      wonAt: null,
      closeDate: d("2031-03-01"),
      lastActivityAt: d("2031-01-20"),
    },
    {
      ownerId: "a",
      stage: "QUALIFY",
      amount: 80,
      weightedValue: 8,
      createdAt: d("2031-02-15"),
      wonAt: null,
      closeDate: d("2031-03-20"),
      lastActivityAt: d("2031-02-19"),
    },
    // won before the period: not counted as won this period
    {
      ownerId: "b",
      stage: "CLOSED_WON",
      amount: 999,
      weightedValue: 999,
      createdAt: d("2030-10-01"),
      wonAt: d("2030-12-01"),
      closeDate: d("2030-12-01"),
      lastActivityAt: d("2030-12-01"),
    },
  ],
  activities: [
    { createdById: "a", occurredAt: d("2031-02-10") },
    { createdById: "a", occurredAt: d("2031-02-19") },
    { createdById: "a", occurredAt: d("2030-12-01") }, // older than 30 days
    { createdById: "b", occurredAt: d("2031-02-18") },
  ],
  tasks: [
    { ownerId: "a", dueAt: d("2031-02-10"), doneAt: null }, // overdue
    { ownerId: "a", dueAt: d("2031-02-25"), doneAt: null }, // not yet due
    { ownerId: "b", dueAt: d("2031-02-01"), doneAt: d("2031-02-02") }, // done
  ],
  targets: new Map([["a", 800]]),
};

describe("scorecards (team performance)", () => {
  const [a, b] = scorecards(input, PERIOD, NOW);

  it("counts won value and deals closed in the period, against the target", () => {
    expect(a).toMatchObject({ userId: "a", won: 400, wonCount: 2, target: 800 });
    expect(a!.attainment).toBeCloseTo(0.5);
    expect(b).toMatchObject({ userId: "b", won: 0, wonCount: 0, target: null, attainment: null });
  });

  it("works out win rate, average deal and average days to win from the period's closes", () => {
    expect(a!.winRate).toBeCloseTo(2 / 3);
    expect(a!.avgDeal).toBe(200);
    expect(a!.avgCycleDays).toBe(20);
    expect(b!.winRate).toBeNull();
    expect(b!.avgCycleDays).toBeNull();
  });

  it("shows open pipeline, stale deals, activity in the last 30 days and overdue tasks", () => {
    expect(a).toMatchObject({
      openCount: 2,
      openWeighted: 128,
      stale: 1,
      activities30: 2,
      overdue: 1,
    });
    expect(b).toMatchObject({ openCount: 0, stale: 0, activities30: 1, overdue: 0 });
  });
});

describe("rollUp (a team's line)", () => {
  it("adds up values and recomputes the rates from the totals", () => {
    const rows = scorecards(input, PERIOD, NOW);
    const t = rollUp(rows, 1000);
    expect(t).toMatchObject({ won: 400, wonCount: 2, target: 1000, openCount: 2, activities30: 3 });
    expect(t.attainment).toBeCloseTo(0.4);
    expect(t.winRate).toBeCloseTo(2 / 3);
    expect(t.avgCycleDays).toBe(20);
  });

  it("has no attainment without a target, and empty rates for an empty team", () => {
    const t = rollUp([], null);
    expect(t).toMatchObject({
      won: 0,
      target: null,
      attainment: null,
      winRate: null,
      avgDeal: null,
    });
  });
});
