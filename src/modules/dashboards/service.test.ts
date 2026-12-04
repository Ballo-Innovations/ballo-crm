import type { Grade } from "@prisma/client";

import type { DefaultStage as Stage } from "@/modules/pipeline/types";
import { describe, expect, it } from "vitest";

import {
  executiveKpis,
  forecastByMonth,
  formatCycle,
  formatRate,
  quarterOf,
  type ForecastDeal,
} from "./service";

// E6-01: executive KPIs and the monthly forecast. docs/01-product/03-vsi-and-dashboards-spec.md,
// "Forecast definitions": a deal belongs to the month of its close date; Closed is the amount
// of Closed Won deals; Commit is the weighted value of open Gold or Platinum deals; Best case
// is the weighted value of all open deals; win rate is won / (won + lost) by count over the
// last 12 months.

const NOW = new Date("2026-11-20T08:00:00Z"); // Q4 2026
const day = (iso: string) => new Date(`${iso}T00:00:00Z`);
let n = 0;
const deal = (over: Partial<ForecastDeal>): ForecastDeal => ({
  id: `d${++n}`,
  stage: "NEGOTIATE" as Stage,
  grade: "SILVER" as Grade,
  amount: 1_000_00,
  weightedValue: 500_00,
  closeDate: day("2026-12-15"),
  createdAt: day("2026-09-01"),
  wonAt: null,
  ...over,
});

describe("quarterOf", () => {
  it.each([
    ["2026-01-01T00:00:00Z", "2026-01-01", "2026-04-01", "Q1 2026"],
    ["2026-11-20T08:00:00Z", "2026-10-01", "2027-01-01", "Q4 2026"],
    ["2026-06-30T23:59:59Z", "2026-04-01", "2026-07-01", "Q2 2026"],
  ])("%s is in [%s, %s)", (now, from, to, label) => {
    const q = quarterOf(new Date(now));
    expect(q.from.toISOString().slice(0, 10)).toBe(from);
    expect(q.to.toISOString().slice(0, 10)).toBe(to);
    expect(q.label).toBe(label);
  });
});

describe("executiveKpis", () => {
  const deals = [
    deal({ grade: "GOLD", weightedValue: 600_00 }), // open, this quarter, commit
    deal({ grade: "PLATINUM", weightedValue: 300_00, closeDate: day("2026-10-05") }), // commit
    deal({ grade: "SILVER", weightedValue: 200_00 }), // open, this quarter, best only
    deal({ grade: "GOLD", weightedValue: 900_00, closeDate: day("2027-02-01") }), // next quarter
    deal({ stage: "QUALIFY", grade: "BRONZE", weightedValue: 50_00, closeDate: day("2027-03-01") }),
    deal({
      stage: "CLOSED_WON",
      amount: 4_000_00,
      closeDate: day("2026-08-10"),
      createdAt: day("2026-06-11"),
      wonAt: day("2026-08-10"), // 60 days
    }),
    deal({
      stage: "CLOSED_WON",
      amount: 2_000_00,
      closeDate: day("2026-10-20"),
      createdAt: day("2026-09-20"),
      wonAt: day("2026-10-20"), // 30 days
    }),
    deal({ stage: "CLOSED_LOST", closeDate: day("2026-09-01") }),
    deal({ stage: "CLOSED_LOST", closeDate: day("2026-07-01") }),
    // More than 12 months ago: not in the win rate or the cycle.
    deal({ stage: "CLOSED_LOST", closeDate: day("2025-10-01") }),
    deal({
      stage: "CLOSED_WON",
      closeDate: day("2025-11-01"),
      createdAt: day("2025-01-01"),
      wonAt: day("2025-11-01"),
    }),
  ];
  const kpis = executiveKpis({ arr: 9_000_000_00, deals }, NOW);

  it("total ARR is the sum of active subscriptions it is given", () => {
    expect(kpis.arr).toBe(9_000_000_00);
  });

  it("weighted pipeline is the weighted value of every open deal", () => {
    expect(kpis.weightedPipeline).toBe(600_00 + 300_00 + 200_00 + 900_00 + 50_00);
    expect(kpis.openDeals).toBe(5);
  });

  it("forecast this quarter: commit is Gold and Platinum, best case is every open deal closing in it", () => {
    expect(kpis.quarter.label).toBe("Q4 2026");
    expect(kpis.quarter.commit).toBe(900_00);
    expect(kpis.quarter.best).toBe(1_100_00);
    expect(kpis.quarter.commit).toBeLessThanOrEqual(kpis.quarter.best);
  });

  it("win rate is won / (won + lost) by count over the last 12 months", () => {
    expect(kpis.winRate).toBe(0.5); // 2 won, 2 lost
    expect(kpis.closedLast12Months).toEqual({ won: 2, lost: 2 });
  });

  it("average deal cycle is the mean days from created to won, for deals won in the last 12 months", () => {
    expect(kpis.avgCycleDays).toBe(45); // (60 + 30) / 2
  });

  it("has no win rate or cycle when nothing has closed", () => {
    const empty = executiveKpis({ arr: 0, deals: [deal({})] }, NOW);
    expect(empty.winRate).toBeNull();
    expect(empty.avgCycleDays).toBeNull();
    expect(executiveKpis({ arr: 0, deals: [] }, NOW)).toMatchObject({
      weightedPipeline: 0,
      openDeals: 0,
      quarter: { commit: 0, best: 0 },
    });
  });

  it("ignores a won deal whose win date is before it was created (bad data) in the cycle", () => {
    const k = executiveKpis(
      {
        arr: 0,
        deals: [
          deal({
            stage: "CLOSED_WON",
            closeDate: day("2026-10-01"),
            createdAt: day("2026-11-01"),
            wonAt: day("2026-10-01"),
          }),
        ],
      },
      NOW,
    );
    expect(k.avgCycleDays).toBeNull();
    expect(k.winRate).toBe(1);
  });
});

describe("forecastByMonth", () => {
  const deals = [
    deal({ grade: "GOLD", weightedValue: 600_00, closeDate: day("2026-12-15") }),
    deal({ grade: "SILVER", weightedValue: 200_00, closeDate: day("2026-12-01") }),
    deal({ grade: "PLATINUM", weightedValue: 300_00, closeDate: day("2027-01-31") }),
    deal({ stage: "CLOSED_WON", amount: 4_000_00, closeDate: day("2026-10-10") }),
    deal({ stage: "CLOSED_WON", amount: 1_000_00, closeDate: day("2026-10-28") }),
    deal({ stage: "CLOSED_LOST", amount: 9_000_00, closeDate: day("2026-10-12") }),
    deal({ grade: "GOLD", weightedValue: 700_00, closeDate: day("2028-01-01") }), // out of range
  ];
  const months = forecastByMonth(deals, NOW, { back: 2, ahead: 3 });

  it("has one row per month, oldest first, around the current month", () => {
    expect(months.map((m) => m.key)).toEqual([
      "2026-09",
      "2026-10",
      "2026-11",
      "2026-12",
      "2027-01",
      "2027-02",
    ]);
    expect(months.map((m) => m.label)).toEqual(["Sep", "Oct", "Nov", "Dec", "Jan 27", "Feb"]);
    expect(months.find((m) => m.key === "2026-11")!.current).toBe(true);
  });

  it("puts each deal in the month of its close date", () => {
    const by = Object.fromEntries(months.map((m) => [m.key, m]));
    expect(by["2026-10"]).toMatchObject({ closed: 5_000_00, commit: 0, best: 0 });
    expect(by["2026-12"]).toMatchObject({ closed: 0, commit: 600_00, best: 800_00 });
    expect(by["2027-01"]).toMatchObject({ closed: 0, commit: 300_00, best: 300_00 });
    expect(by["2026-09"]).toMatchObject({ closed: 0, commit: 0, best: 0 });
  });

  it("commit is never above best case in any month (TC-53)", () => {
    for (const m of months) expect(m.commit).toBeLessThanOrEqual(m.best);
    // And for any mix of grades and stages.
    const grades: Grade[] = ["BRONZE", "SILVER", "GOLD", "PLATINUM"];
    const stages: Stage[] = [
      "QUALIFY",
      "DISCOVER",
      "PROPOSE",
      "NEGOTIATE",
      "CLOSED_WON",
      "CLOSED_LOST",
    ];
    const many = Array.from({ length: 200 }, (_, i) =>
      deal({
        grade: grades[i % 4]!,
        stage: stages[(i * 7) % 6]!,
        weightedValue: (i * 37) % 1000,
        amount: 1000 + i,
        closeDate: new Date(Date.UTC(2026, 8 + (i % 8), 1 + (i % 27))),
      }),
    );
    for (const m of forecastByMonth(many, NOW, { back: 3, ahead: 6 })) {
      expect(m.commit).toBeLessThanOrEqual(m.best);
    }
  });

  it("lost deals are in none of the three series", () => {
    const total = months.reduce((s, m) => s + m.closed + m.best, 0);
    expect(total).toBe(5_000_00 + 800_00 + 300_00);
  });
});

describe("formatting", () => {
  it("formatRate: a whole percentage, or a dash when there is none", () => {
    expect(formatRate(0.5)).toBe("50%");
    expect(formatRate(0.666)).toBe("67%");
    expect(formatRate(null)).toBe("-");
  });

  it("formatCycle: whole days, or a dash", () => {
    expect(formatCycle(45)).toBe("45 days");
    expect(formatCycle(1)).toBe("1 day");
    expect(formatCycle(44.6)).toBe("45 days");
    expect(formatCycle(null)).toBe("-");
  });
});
