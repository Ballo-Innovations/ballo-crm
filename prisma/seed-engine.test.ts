import type { EngagementType } from "@prisma/client";
import { describe, expect, it } from "vitest";

import { accountEngagementScore } from "../src/modules/engagement/service";
import { computeScore, daysBetween, median } from "../src/modules/intelligence/service";

import { buildDemo, SEED_TODAY } from "./seed-demo";
import { seedAccounts } from "./seed-data";

// The seed cannot import the scoring engine (it runs in an image without src/), so it carries a
// copy of the formula. This test is what keeps the copy honest: every seeded deal's score,
// grade and weighted value must be exactly what the real engine computes from the same facts.
// It also proves the seeded facts give the spread the demo needs (seed spec; TC-20).

const demo = buildDemo();
const accounts = new Map([...seedAccounts(), ...demo.accounts].map((a) => [a.name, a]));
// Any moment on the day the seed runs gives the same scores; noon is the middle of it.
const NOW = new Date(SEED_TODAY.getTime() + 12 * 60 * 60 * 1000);
const DAY = 86_400_000;

function engineScore(deal: (typeof demo.opportunities)[number]) {
  const account = accounts.get(deal.account)!;
  const events = demo.events.filter((e) => e.account === deal.account);
  const recent = events.filter((e) => NOW.getTime() - e.occurredAt.getTime() <= 90 * DAY);
  const mix: Partial<Record<EngagementType, number>> = {};
  for (const e of recent) mix[e.type] = (mix[e.type] ?? 0) + 1;
  return computeScore({
    stage: deal.stage,
    amount: deal.amount,
    committee: deal.committee,
    engagementScore: accountEngagementScore(events, NOW),
    engagementMix: mix,
    daysSinceActivity: daysBetween(deal.lastActivityAt, NOW),
    sectorMedianAmount: median(
      demo.opportunities
        .filter(
          (o) => o.stage !== "CLOSED_LOST" && accounts.get(o.account)!.sector === account.sector,
        )
        .map((o) => o.amount),
    ),
    lifecycle: account.lifecycle,
    competitorPresent: deal.competitorPresent,
    budgetConfirmed: deal.budgetConfirmed,
  });
}

const open = demo.opportunities.filter((o) => !o.stage.startsWith("CLOSED"));
const count = (grade: string) => open.filter((o) => o.grade === grade).length;

describe("the seeded scores are the engine's scores", () => {
  it("every deal's score, grade and weighted value equal computeScore of its seeded facts", () => {
    const different = demo.opportunities
      .map((o) => ({ o, e: engineScore(o) }))
      .filter(
        ({ o, e }) =>
          o.score !== e.score || o.grade !== e.grade || o.weightedValue !== e.weightedValue,
      )
      .map(({ o, e }) => `${o.name}: seed ${o.score}/${o.grade}, engine ${e.score}/${e.grade}`);
    expect(different).toEqual([]);
  });

  it("no deal's last activity is before an event logged against it", () => {
    for (const e of demo.events) {
      if (!e.opportunity) continue;
      const deal = demo.opportunities.find((o) => o.name === e.opportunity)!;
      expect(deal.lastActivityAt.getTime()).toBeGreaterThanOrEqual(e.occurredAt.getTime());
    }
  });
});

describe("the worked example (TC-20)", () => {
  const example = demo.opportunities.find((o) => o.name === "Zambezi Commercial Bank - DRaaS")!;

  it("computes to 58 / GOLD through the real engine, from its seeded facts", () => {
    const out = engineScore(example);
    expect(out).toMatchObject({ score: 58, grade: "GOLD" });
    expect(example).toMatchObject({ score: 58, grade: "GOLD" });
  });

  it("has the spec's factors: Negotiate, coverage 70%, engagement 60, everything else 1.0", () => {
    const factors = Object.fromEntries(engineScore(example).factors.map((f) => [f.key, f]));
    expect(factors.stage).toMatchObject({ value: 0.75 });
    expect(factors.committee).toMatchObject({ value: 0.88 });
    expect(factors.engagement).toMatchObject({
      value: 0.88,
      label: "Engagement 60/100 (2 demos, meeting, 4 email replies)",
    });
    for (const key of ["recency", "size", "health", "competitor", "budget"]) {
      expect(factors[key]).toMatchObject({ value: 1 });
    }
  });
});

describe("the spread of grades the engine gives the seeded open deals", () => {
  it("has every grade", () => {
    expect(new Set(open.map((o) => o.grade))).toEqual(
      new Set(["PLATINUM", "GOLD", "SILVER", "BRONZE"]),
    );
  });

  it("has at least 4 Platinum, 10 Gold and 15 Silver (seed spec minimums)", () => {
    expect(count("PLATINUM")).toBeGreaterThanOrEqual(4);
    expect(count("GOLD")).toBeGreaterThanOrEqual(10);
    expect(count("SILVER")).toBeGreaterThanOrEqual(15);
  });

  it("every Platinum deal meets the rule: 75+, economic buyer engaged, budget confirmed", () => {
    for (const o of open.filter((d) => d.grade === "PLATINUM")) {
      expect(o.score).toBeGreaterThanOrEqual(75);
      expect(o.budgetConfirmed).toBe(true);
      expect(o.committee.some((m) => m.role === "ECONOMIC_BUYER" && m.engaged)).toBe(true);
    }
  });

  it("has at least 4 Gold or better deals with no activity for 10 days or more, for the insight", () => {
    const quiet = open.filter(
      (o) =>
        (o.grade === "GOLD" || o.grade === "PLATINUM") &&
        SEED_TODAY.getTime() - o.lastActivityAt.getTime() >= 10 * DAY,
    );
    expect(quiet.length).toBeGreaterThanOrEqual(4);
  });

  it("has open deals quiet for over 30 days, all Bronze, for the stale downgrade (TC-23)", () => {
    const stale = open.filter((o) => SEED_TODAY.getTime() - o.lastActivityAt.getTime() > 30 * DAY);
    expect(stale.length).toBeGreaterThanOrEqual(4);
    expect(stale.every((o) => o.grade === "BRONZE")).toBe(true);
  });

  it("gives the accounts hosting Gold and Platinum deals an engagement score of 85 or more", () => {
    for (const o of open.filter((d) => d.grade === "PLATINUM" || d.grade === "GOLD")) {
      if (o.name === "Zambezi Commercial Bank - DRaaS") continue;
      const events = demo.events.filter((e) => e.account === o.account);
      expect(accountEngagementScore(events, NOW)).toBeGreaterThanOrEqual(85);
    }
  });
});

describe("deal age, for the average deal cycle (E6-01)", () => {
  it("every deal was opened 25 to 119 days before it was won or last touched", () => {
    for (const o of demo.opportunities) {
      const end = (o.wonAt ?? o.lastActivityAt).getTime();
      const days = (end - o.createdAt.getTime()) / DAY;
      expect(days).toBeGreaterThanOrEqual(25);
      expect(days).toBeLessThanOrEqual(119);
    }
  });
});
