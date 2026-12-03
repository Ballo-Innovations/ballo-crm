import { describe, expect, it } from "vitest";

import {
  diffSnapshots,
  forecastAccuracy,
  openValue,
  snapshotLabel,
  weekStart,
  weeklyDue,
} from "./service";
import type { SnapDeal } from "./types";

// E17-04: the diff and accuracy are pure functions.
const Q = { start: new Date("2031-01-01T00:00:00Z"), end: new Date("2031-04-01T00:00:00Z") };
const IN = new Date("2031-02-15T00:00:00Z");
const OUT = new Date("2031-05-10T00:00:00Z");
const d = (id: string, o: Partial<SnapDeal> = {}): SnapDeal => ({
  opportunityId: id,
  name: id,
  stage: "PROPOSE",
  amount: 100,
  closeDate: IN,
  grade: "GOLD",
  ...o,
});
const bar = (diff: ReturnType<typeof diffSnapshots>, kind: string) =>
  diff.bars.find((b) => b.kind === kind)!;

describe("weekly slot", () => {
  it("weeks start on Monday 00:00 UTC", () => {
    expect(weekStart(new Date("2031-03-05T15:00:00Z"))).toEqual(new Date("2031-03-03T00:00:00Z")); // Wed
    expect(weekStart(new Date("2031-03-03T00:00:00Z"))).toEqual(new Date("2031-03-03T00:00:00Z")); // Mon
    expect(weekStart(new Date("2031-03-09T23:59:00Z"))).toEqual(new Date("2031-03-03T00:00:00Z")); // Sun
  });

  it("runs once a week: not again after a snapshot since Monday", () => {
    const now = new Date("2031-03-05T10:00:00Z");
    expect(weeklyDue(now, null)).toBe(true);
    expect(weeklyDue(now, new Date("2031-03-02T23:00:00Z"))).toBe(true);
    expect(weeklyDue(now, new Date("2031-03-03T06:00:00Z"))).toBe(false);
  });
});

describe("diffSnapshots", () => {
  it("puts every deal in one bar, and the old total plus the bars is the new total", () => {
    const before = [
      d("same"),
      d("won", { amount: 300 }),
      d("lost", { amount: 50 }),
      d("pushed", { amount: 70 }),
      d("pulled", { amount: 40, closeDate: OUT }),
      d("up", { amount: 100 }),
      d("down", { amount: 100 }),
      d("gone", { amount: 25 }),
      d("moved", { stage: "DISCOVER" }),
    ];
    const after = [
      d("same"),
      d("won", { amount: 300, stage: "CLOSED_WON" }),
      d("lost", { amount: 50, stage: "CLOSED_LOST" }),
      d("pushed", { amount: 70, closeDate: OUT }),
      d("pulled", { amount: 40 }),
      d("up", { amount: 160 }),
      d("down", { amount: 80 }),
      d("new", { amount: 500 }),
      d("moved", { stage: "NEGOTIATE" }),
    ];
    const diff = diffSnapshots(before, after, Q);
    expect(diff.from).toBe(100 + 300 + 50 + 70 + 100 + 100 + 25 + 100);
    expect(diff.to).toBe(100 + 40 + 160 + 80 + 500 + 100);
    expect(diff.from + diff.bars.reduce((n, b) => n + b.total, 0)).toBe(diff.to);
    expect(bar(diff, "ADDED")).toMatchObject({ total: 500 });
    expect(bar(diff, "WON").total).toBe(-300);
    expect(bar(diff, "LOST").total).toBe(-50);
    expect(bar(diff, "PUSHED_OUT").total).toBe(-70);
    expect(bar(diff, "PULLED_IN").total).toBe(40);
    expect(bar(diff, "AMOUNT_UP").total).toBe(60);
    expect(bar(diff, "AMOUNT_DOWN").total).toBe(-20);
    expect(bar(diff, "REMOVED").total).toBe(-25);
    const counted = diff.bars.flatMap((b) => b.deals.map((x) => x.opportunityId));
    expect(new Set(counted).size).toBe(counted.length);
    expect(counted).not.toContain("same");
    expect(diff.moved.map((x) => x.opportunityId)).toEqual(["moved"]);
  });

  it("a deal that moves backwards a stage is a stage move, not a value change", () => {
    const diff = diffSnapshots([d("x", { stage: "NEGOTIATE" })], [d("x", { stage: "QUALIFY" })], Q);
    expect(diff.bars.every((b) => b.deals.length === 0)).toBe(true);
    expect(diff.moved[0]).toMatchObject({ fromStage: "NEGOTIATE", toStage: "QUALIFY", delta: 0 });
  });

  it("deals outside the period, before and after, change nothing", () => {
    const diff = diffSnapshots(
      [d("x", { closeDate: OUT })],
      [d("x", { closeDate: OUT, amount: 999 })],
      Q,
    );
    expect(diff).toMatchObject({ from: 0, to: 0 });
    expect(diff.bars.every((b) => b.deals.length === 0)).toBe(true);
  });

  it("the open value is the amount of an open deal closing in the period only", () => {
    expect(openValue(d("a"), Q)).toBe(100);
    expect(openValue(d("a", { stage: "CLOSED_WON" }), Q)).toBe(0);
    expect(openValue(d("a", { closeDate: Q.end }), Q)).toBe(0);
    expect(openValue(undefined, Q)).toBe(0);
  });
});

describe("forecastAccuracy", () => {
  it("is closed over commit, and nothing for a zero commit", () => {
    expect(forecastAccuracy(870, 1000)).toBe(0.87);
    expect(forecastAccuracy(1200, 1000)).toBe(1.2);
    expect(forecastAccuracy(500, 0)).toBeNull();
  });
});

describe("snapshotLabel", () => {
  it("names a snapshot by its day and time in Lusaka", () => {
    // 06:30 UTC is 08:30 in Lusaka (UTC+2).
    expect(snapshotLabel(new Date("2031-03-03T06:30:00Z"))).toBe("Mon, 3 Mar 2031, 08:30");
  });
});
