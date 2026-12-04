import type { CommitteeRole, Grade } from "@prisma/client";
import { describe, expect, it } from "vitest";

import {
  computeScore,
  downgradeOnce,
  gradeFor,
  jobsEnabled,
  nightlyDue,
  STALE_DOWNGRADE_DAYS,
  type ScoreInput,
} from "./service";

// E4-05: the nightly recompute job and the stale downgrade rule. Scoring spec: "Grades
// downgrade one level if no activity in 30 days."

const member = (role: CommitteeRole, engaged = true) => ({ role, engaged });
const strong: ScoreInput = {
  stage: "NEGOTIATE",
  amount: 500_000_00,
  committee: [
    member("ECONOMIC_BUYER"),
    member("CHAMPION"),
    member("TECHNICAL_BUYER"),
    member("PROCUREMENT"),
  ],
  engagementScore: 100,
  daysSinceActivity: 0,
  sectorMedianAmount: 500_000_00,
  lifecycle: "ACTIVE",
  competitorPresent: false,
  budgetConfirmed: true,
};
const champion = {
  committee: [member("CHAMPION"), member("ECONOMIC_BUYER")],
  budgetConfirmed: true,
};

describe("stale downgrade rule", () => {
  it("is 30 days", () => {
    expect(STALE_DOWNGRADE_DAYS).toBe(30);
  });

  it.each<[number, number, Grade]>([
    [80, 30, "PLATINUM"], // exactly 30 days: not yet
    [80, 31, "GOLD"],
    [60, 31, "SILVER"],
    [40, 31, "BRONZE"],
    [10, 31, "BRONZE"], // Bronze stays Bronze
    [80, 365, "GOLD"], // a year quiet is still one grade, not four
  ])("score %i after %i quiet days is %s", (score, days, expected) => {
    expect(gradeFor(score, champion, days)).toBe(expected);
  });

  it("drops exactly one grade, and Bronze stays Bronze", () => {
    expect(downgradeOnce("PLATINUM")).toBe("GOLD");
    expect(downgradeOnce("GOLD")).toBe("SILVER");
    expect(downgradeOnce("SILVER")).toBe("BRONZE");
    expect(downgradeOnce("BRONZE")).toBe("BRONZE");
  });

  it("running it twice does not downgrade twice: the grade comes from the facts, not the last grade", () => {
    const once = gradeFor(80, champion, 45);
    const twice = gradeFor(80, champion, 45);
    expect(once).toBe("GOLD");
    expect(twice).toBe(once);
    // The same through the whole engine: scoring the same facts again changes nothing.
    const a = computeScore({ ...strong, daysSinceActivity: 45 });
    const b = computeScore({ ...strong, daysSinceActivity: 45 });
    expect(b).toEqual(a);
  });
});

describe("the explanation says why", () => {
  it("a deal quiet for more than 30 days names the days and the rule", () => {
    const out = computeScore({ ...strong, daysSinceActivity: 45 });
    // 75 x 0.2 (recency) = 15: already Bronze, so there is no lower grade to drop to.
    expect(out).toMatchObject({ score: 15, grade: "BRONZE" });
    expect(out.gradeNote).toBe(
      "No activity for 45 days: grades drop one level after 30 (Bronze stays Bronze)",
    );
    expect(out.factors.find((f) => f.key === "recency")).toMatchObject({
      label: "Last activity 45 days ago",
      value: 0.2,
      impact: "-",
    });
    expect(out.nextBestActions).toContain("Log a call or meeting this week");
  });

  it("a deal active within 30 days has the ordinary note", () => {
    expect(computeScore({ ...strong, daysSinceActivity: 30 }).gradeNote).not.toMatch(/No activity/);
  });
});

describe("nightlyDue: the job runs once a day, after 02:00 in Lusaka (00:00 UTC)", () => {
  const at = (iso: string) => new Date(iso);
  it.each<[string, string | null, boolean]>([
    ["2026-12-02T00:05:00Z", "2026-12-01T00:01:00Z", true], // past tonight's time, last ran last night
    ["2026-12-02T00:05:00Z", "2026-12-02T00:01:00Z", false], // already ran tonight
    ["2026-12-01T23:50:00Z", "2026-12-01T00:01:00Z", false], // not time yet
    ["2026-12-02T09:00:00Z", "2026-11-28T00:01:00Z", true], // the app was down for days: catch up
    ["2026-12-02T09:00:00Z", null, true], // never ran
    ["2026-12-02T09:00:00Z", "2026-12-02T08:00:00Z", false], // a manual run today counts
  ])("now %s, last run %s -> %s", (now, last, expected) => {
    expect(nightlyDue(at(now), last ? at(last) : null)).toBe(expected);
  });
});

describe("nightlyDue in the organisation's time zone (E12-16): after 02:00 its own night", () => {
  const at = (iso: string) => new Date(iso);
  it.each<[string, string, string | null, boolean]>([
    // New York in winter is UTC-5: 02:00 there is 07:00 UTC.
    ["America/New_York", "2026-12-02T06:55:00Z", "2026-12-01T07:01:00Z", false],
    ["America/New_York", "2026-12-02T07:05:00Z", "2026-12-01T07:01:00Z", true],
    // ...and UTC-4 in summer: 02:00 there is 06:00 UTC.
    ["America/New_York", "2026-07-02T06:05:00Z", "2026-07-01T06:01:00Z", true],
    // Kolkata is UTC+5:30: 02:00 there is 20:30 UTC the evening before.
    ["Asia/Kolkata", "2026-12-01T20:35:00Z", "2026-11-30T20:31:00Z", true],
    ["Asia/Kolkata", "2026-12-01T20:25:00Z", "2026-11-30T20:31:00Z", false],
    // Lusaka, named, is the same as the default.
    ["Africa/Lusaka", "2026-12-02T00:05:00Z", "2026-12-01T00:01:00Z", true],
    ["Africa/Lusaka", "2026-12-01T23:50:00Z", "2026-12-01T00:01:00Z", false],
  ])("%s: now %s, last run %s -> %s", (zone, now, last, expected) => {
    expect(nightlyDue(at(now), last ? at(last) : null, zone)).toBe(expected);
  });
});

describe("jobsEnabled", () => {
  it("is on for deployed environments and off locally, unless JOBS_ENABLED says otherwise", () => {
    expect(jobsEnabled({ APP_ENV: "dev" })).toBe(true);
    expect(jobsEnabled({ APP_ENV: "stage" })).toBe(true);
    expect(jobsEnabled({ APP_ENV: "prod" })).toBe(true);
    expect(jobsEnabled({ APP_ENV: "local" })).toBe(false);
    expect(jobsEnabled({})).toBe(false);
    expect(jobsEnabled({ APP_ENV: "local", JOBS_ENABLED: "true" })).toBe(true);
    expect(jobsEnabled({ APP_ENV: "prod", JOBS_ENABLED: "false" })).toBe(false);
    expect(jobsEnabled({ APP_ENV: "prod", JOBS_ENABLED: "" })).toBe(true);
  });
});
