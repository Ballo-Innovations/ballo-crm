import { describe, expect, it } from "vitest";

import {
  attainment,
  coverage,
  figuresFor,
  formatAttainment,
  formatCoverage,
  gapToTarget,
  parsePeriod,
  periodOptions,
  pickPeriod,
  targetStatus,
  teamTargetRows,
  totalOf,
  withTarget,
  type TargetDeal,
} from "./service";

// E17-03: attainment, gap, coverage and the on-track rule are pure functions
// (docs/01-product/03-vsi-and-dashboards-spec.md, "Targets and attainment").
const Q1 = parsePeriod("2031-Q1")!;
const deal = (o: Partial<TargetDeal>): TargetDeal => ({
  ownerId: "u1",
  stage: "NEGOTIATE",
  grade: "GOLD",
  amount: 0,
  weightedValue: 0,
  closeDate: new Date("2031-02-15"),
  ...o,
});

describe("periods", () => {
  it("parses months and quarters into [start, end) in UTC", () => {
    expect(parsePeriod("2031-03")).toMatchObject({
      kind: "MONTH",
      label: "Mar 2031",
      start: new Date("2031-03-01T00:00:00Z"),
      end: new Date("2031-04-01T00:00:00Z"),
    });
    expect(parsePeriod("2031-Q4")).toMatchObject({
      kind: "QUARTER",
      label: "Q4 2031",
      start: new Date("2031-10-01T00:00:00Z"),
      end: new Date("2032-01-01T00:00:00Z"),
    });
    for (const bad of ["2031-13", "2031-Q5", "2031-00", "Q1", "", null, undefined]) {
      expect(parsePeriod(bad)).toBeNull();
    }
  });

  it("offers this, next and last quarter and month, crossing the year; defaults to this quarter", () => {
    const now = new Date("2031-01-10T12:00:00Z");
    expect(periodOptions(now).map((p) => p.key)).toEqual([
      "2031-Q1",
      "2031-Q2",
      "2030-Q4",
      "2031-01",
      "2031-02",
      "2030-12",
    ]);
    expect(pickPeriod("nonsense", now).key).toBe("2031-Q1");
    expect(pickPeriod("2030-07", now).key).toBe("2030-07");
  });
});

describe("figuresFor", () => {
  it("uses the forecast definitions for deals closing in the period only", () => {
    const f = figuresFor(
      [
        deal({ stage: "CLOSED_WON", amount: 500 }),
        deal({ stage: "CLOSED_LOST", amount: 900, weightedValue: 900 }),
        deal({ grade: "GOLD", weightedValue: 100 }),
        deal({ grade: "PLATINUM", weightedValue: 50 }),
        deal({ grade: "SILVER", weightedValue: 30 }),
        deal({ stage: "CLOSED_WON", amount: 7, closeDate: new Date("2031-04-01T00:00:00Z") }),
        deal({ weightedValue: 9, closeDate: new Date("2030-12-31T23:59:59Z") }),
      ],
      Q1,
    );
    expect(f).toEqual({ closed: 500, commit: 150, best: 180 });
  });
});

describe("attainment, gap and coverage", () => {
  it("attainment is closed over target; null with no target or a zero target", () => {
    expect(attainment(750, 1000)).toBe(0.75);
    expect(attainment(1500, 1000)).toBe(1.5);
    expect(attainment(10, null)).toBeNull();
    expect(attainment(10, 0)).toBeNull();
  });

  it("gap never goes below zero; coverage is best case over the gap", () => {
    expect(gapToTarget(300, 1000)).toBe(700);
    expect(gapToTarget(1300, 1000)).toBe(0);
    expect(gapToTarget(0, null)).toBeNull();
    expect(coverage(1400, 700)).toBe(2);
    expect(coverage(1400, 0)).toBeNull();
    expect(coverage(1400, null)).toBeNull();
  });

  it("formats 75% and 2.4x, and a dash when there is nothing", () => {
    expect(formatAttainment(0.754)).toBe("75%");
    expect(formatAttainment(null)).toBe("-");
    expect(formatCoverage(2.43)).toBe("2.4x");
    expect(formatCoverage(null)).toBe("-");
  });
});

describe("targetStatus (the on-track rule)", () => {
  const f = { closed: 400, commit: 300, best: 500 };
  it.each([
    [null, "NO_TARGET"],
    [0, "HIT"],
    [400, "HIT"],
    [700, "ON_TRACK"],
    [701, "AT_RISK"],
    [900, "AT_RISK"],
    [901, "BEHIND"],
  ] as const)("target %s is %s", (target, status) => {
    expect(targetStatus(f, target)).toBe(status);
  });

  it("a zero target is hit, with no attainment figure and nothing left to cover", () => {
    expect(withTarget({ closed: 0, commit: 0, best: 50 }, 0)).toEqual({
      closed: 0,
      commit: 0,
      best: 50,
      target: 0,
      attainment: null,
      gap: 0,
      coverage: null,
      status: "HIT",
    });
  });
});

describe("totalOf", () => {
  it("adds every rep, and the target only from the reps who have one", () => {
    const rows = [
      withTarget({ closed: 100, commit: 50, best: 80 }, 400),
      withTarget({ closed: 300, commit: 0, best: 20 }, null),
      withTarget({ closed: 0, commit: 10, best: 10 }, 100),
    ];
    expect(totalOf(rows)).toMatchObject({
      closed: 400,
      commit: 60,
      best: 110,
      target: 500,
      attainment: 0.8,
      gap: 100,
      coverage: 1.1,
      // 400 + 60 commit is under 500; only 400 + 110 best case reaches it.
      status: "AT_RISK",
    });
  });

  it("with no targets set the total says so instead of showing zero", () => {
    expect(totalOf([withTarget({ closed: 5, commit: 0, best: 0 }, null)])).toMatchObject({
      target: null,
      attainment: null,
      gap: null,
      status: "NO_TARGET",
    });
  });
});

describe("teamTargetRows (E18-02)", () => {
  const teams = [
    { id: "top", name: "Sales", depth: 0, parentTeamId: null },
    { id: "lsk", name: "Lusaka", depth: 1, parentTeamId: "top" },
  ];
  const rows = [
    { userId: "a", closed: 100, commit: 10, best: 50 },
    { userId: "b", closed: 300, commit: 0, best: 0 },
  ];

  it("adds up the people of the team and the teams below it", () => {
    const out = teamTargetRows(
      teams,
      new Map([
        ["top", ["a", "b"]],
        ["lsk", ["a"]],
      ]),
      rows,
      new Map([["top", 800]]),
    );
    expect(out[0]).toMatchObject({ teamId: "top", people: 2, closed: 400, target: 800 });
    expect(out[0]!.attainment).toBeCloseTo(0.5);
    expect(out[1]).toMatchObject({ teamId: "lsk", people: 1, closed: 100, target: null });
    expect(out[1]!.status).toBe("NO_TARGET");
  });

  it("counts someone once even if listed twice", () => {
    const out = teamTargetRows(teams.slice(0, 1), new Map([["top", ["a", "a"]]]), rows, new Map());
    expect(out[0]).toMatchObject({ people: 1, closed: 100 });
  });
});
