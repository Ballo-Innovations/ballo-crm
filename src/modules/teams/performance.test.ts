import { describe, expect, it } from "vitest";

import {
  mostStale,
  rollUp,
  scorecards,
  shownColumns,
  targetsNote,
  type PerfInput,
  type PersonScorecard,
  type Scorecard,
} from "./performance";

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

// Page review (Team dashboard): columns that are empty for everyone are left out, one line says
// who has no target instead of "No target" on every row, and the page leads with who has the
// most stale deals.
describe("shownColumns (which figures the Team page shows)", () => {
  const card = (over: Partial<Scorecard> = {}): Scorecard => ({ ...rollUp([], null), ...over });

  it("leaves out every column that reads -, 0 or no target for everyone", () => {
    expect(shownColumns([card({ stale: 2, openCount: 3 }), card({ overdue: 1 })])).toEqual([
      "open",
      "stale",
      "overdue",
    ]);
  });

  it("shows Target and Attained once anyone has a target, Activity once anyone logged some", () => {
    const cols = shownColumns([
      card({ target: 500, attainment: 0 }),
      card({ activities30: 4 }),
      card(),
    ]);
    expect(cols).toEqual(["target", "attained", "activity"]);
  });

  it("keeps the figures of the period's closes when anyone closed a deal", () => {
    const [a, b] = scorecards(input, PERIOD, NOW);
    expect(shownColumns([a!, b!])).toEqual([
      "won",
      "target",
      "attained",
      "winRate",
      "avgDeal",
      "daysToWin",
      "open",
      "stale",
      "activity",
      "overdue",
    ]);
    expect(shownColumns([b!])).toEqual(["activity"]);
  });

  it("shows no column when nobody has anything yet", () => {
    expect(shownColumns([card(), card()])).toEqual([]);
    expect(shownColumns([])).toEqual([]);
  });
});

describe("mostStale (who leads the Team page)", () => {
  const person = (userId: string, name: string, stale: number): PersonScorecard => ({
    ...rollUp([], null),
    userId,
    name,
    stale,
  });

  it("names who has the most stale deals, of how many in all", () => {
    expect(
      mostStale([person("a", "Ama", 3), person("b", "Bwalya", 7), person("c", "Chola", 1)]),
    ).toEqual({ userId: "b", name: "Bwalya", stale: 7, total: 11 });
  });

  it("breaks a tie by name, and is null when nothing is stale", () => {
    expect(mostStale([person("b", "Bwalya", 2), person("a", "Ama", 2)])?.name).toBe("Ama");
    expect(mostStale([person("a", "Ama", 0)])).toBeNull();
    expect(mostStale([])).toBeNull();
  });
});

describe("targetsNote (one line instead of No target on every row)", () => {
  const person = (target: number | null): PersonScorecard => ({
    ...rollUp([], target),
    userId: "x",
    name: "X",
  });

  it("says nobody has a target when nobody has one", () => {
    expect(targetsNote([person(null), person(null)], "Q4 2026")).toBe(
      "Nobody has a target for Q4 2026 yet.",
    );
  });

  it("counts the people without one when some have one", () => {
    expect(targetsNote([person(500), person(null), person(null)], "Dec 2026")).toBe(
      "2 of 3 people have no target for Dec 2026.",
    );
    expect(targetsNote([person(500), person(null)], "Dec 2026")).toBe(
      "1 of 2 people has no target for Dec 2026.",
    );
  });

  it("says nothing when everyone has a target, or there is nobody", () => {
    expect(targetsNote([person(500)], "Q4 2026")).toBeNull();
    expect(targetsNote([], "Q4 2026")).toBeNull();
  });
});
