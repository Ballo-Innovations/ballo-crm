import { describe, expect, it } from "vitest";
import { LOST_STAGE, WON_STAGE } from "@/modules/pipeline/types";

import {
  attendance,
  B2B_KPIS,
  cleanDashboardKeys,
  cleanKpis,
  conversionRate,
  defaultKpis,
  engagementThisWeek,
  newLeadsCount,
  openPipeline,
  overdueFollowUps,
  ownFigureLabel,
  parseOwnFigure,
  PEOPLE_KPIS,
  resolveDashboardKeys,
  resolveKpis,
  revenue12Months,
  wonThisMonth,
} from "./kpis";

// E21-03: an organisation's own dashboard figures, each computed by a pure function.
const NOW = new Date("2027-03-15T10:00:00Z");
const ago = (d: number) => new Date(NOW.getTime() - d * 24 * 60 * 60 * 1000);

describe("which figures show (E21-03)", () => {
  it("the B2B default is today's strip, in today's order", () => {
    expect(B2B_KPIS).toEqual(["arr", "pipeline", "forecast", "winRate", "cycle"]);
    expect(defaultKpis("b2b")).toBe(B2B_KPIS);
    expect(defaultKpis("church")).toBe(PEOPLE_KPIS);
  });

  it("an organisation's own list wins, cleaned: known keys, once, at most six", () => {
    expect(cleanKpis(["attendance", "bogus", "attendance", "newLeads"])).toEqual([
      "attendance",
      "newLeads",
    ]);
    expect(cleanKpis("arr")).toEqual([]);
    expect(
      cleanKpis(["arr", "pipeline", "forecast", "winRate", "cycle", "newLeads", "revenue"]),
    ).toHaveLength(6);
    expect(resolveKpis(["revenue", "arr"], "church")).toEqual(["revenue", "arr"]);
    expect(resolveKpis([], "b2b")).toEqual([...B2B_KPIS]);
  });

  it("drops the forecast when the organisation switched the forecast off", () => {
    expect(resolveKpis([], "b2b", ["forecast"])).toEqual(["arr", "pipeline", "winRate", "cycle"]);
  });
});

describe("the figures (E21-03)", () => {
  const leads = [
    { createdAt: ago(1), status: "CONVERTED" },
    { createdAt: ago(10), status: "NEW" },
    { createdAt: ago(29), status: "CONVERTED" },
    { createdAt: ago(31), status: "QUALIFIED" },
    { createdAt: ago(5), status: "SUGGESTED" },
    { createdAt: ago(5), status: "REJECTED" },
    { createdAt: ago(100), status: "CONVERTED" },
  ];

  it("new leads in 30 days, leaving out suggested and rejected ones", () => {
    expect(newLeadsCount(leads, NOW)).toBe(3);
    expect(newLeadsCount([], NOW)).toBe(0);
  });

  it("conversion over 90 days", () => {
    expect(conversionRate(leads, NOW)).toBe(0.5);
    expect(conversionRate([], NOW)).toBeNull();
  });

  it("won this month, from the 1st in the organisation's time zone", () => {
    const deals = [
      { wonAt: new Date("2027-03-01T00:30:00+02:00"), amount: 100 },
      { wonAt: new Date("2027-02-28T23:30:00+02:00"), amount: 50 },
      { wonAt: ago(2), amount: 25 },
      { wonAt: null, amount: 999 },
    ];
    expect(wonThisMonth(deals, NOW, "Africa/Lusaka")).toEqual({ count: 2, value: 125 });
  });

  it("open pipeline counts only open stages", () => {
    expect(
      openPipeline([
        { stage: "QUALIFY", amount: 10 },
        { stage: "PROPOSE", amount: 20 },
        { stage: WON_STAGE, amount: 500 },
        { stage: LOST_STAGE, amount: 700 },
      ]),
    ).toEqual({ count: 2, value: 30 });
  });

  it("engagement this week", () => {
    expect(
      engagementThisWeek(
        [{ occurredAt: ago(1) }, { occurredAt: ago(6) }, { occurredAt: ago(8) }],
        NOW,
      ),
    ).toBe(2);
  });

  it("attendance: check-ins and the average per event held in 30 days", () => {
    expect(
      attendance(
        [
          { startsAt: ago(3), attended: 40 },
          { startsAt: ago(10), attended: 21 },
          { startsAt: ago(40), attended: 90 },
          { startsAt: new Date(NOW.getTime() + 86_400_000), attended: 0 },
        ],
        NOW,
      ),
    ).toEqual({ checkIns: 61, events: 2, perEvent: 31 });
    expect(attendance([], NOW)).toEqual({ checkIns: 0, events: 0, perEvent: null });
  });

  it("overdue follow-ups are open and past due", () => {
    expect(
      overdueFollowUps(
        [
          { dueAt: ago(1), doneAt: null },
          { dueAt: ago(1), doneAt: ago(0.5) },
          { dueAt: new Date(NOW.getTime() + 1000), doneAt: null },
        ],
        NOW,
      ),
    ).toBe(1);
  });

  it("revenue over 12 months", () => {
    expect(
      revenue12Months(
        [
          { wonAt: ago(10), amount: 100 },
          { wonAt: ago(364), amount: 50 },
          { wonAt: ago(400), amount: 999 },
          { wonAt: null, amount: 7 },
        ],
        NOW,
      ),
    ).toBe(150);
  });
});

describe("figures from the organisation's own setup", () => {
  it("reads a stored own figure, and nothing else", () => {
    expect(parseOwnFigure("stage:campus_tour")).toEqual({ type: "stage", ref: "campus_tour" });
    expect(parseOwnFigure("product:BSCN")).toEqual({ type: "product", ref: "BSCN" });
    expect(parseOwnFigure("sector:")).toBeNull();
    expect(parseOwnFigure("team:north")).toBeNull();
    expect(parseOwnFigure("stage:a:b")).toBeNull();
    expect(parseOwnFigure(4)).toBeNull();
  });

  it("keeps catalogue keys and own figures together, each once, at most six", () => {
    expect(
      cleanDashboardKeys(["stage:tour", "newLeads", "stage:tour", "nonsense", "sector:primary"]),
    ).toEqual(["stage:tour", "newLeads", "sector:primary"]);
    expect(
      cleanDashboardKeys(["a", "b", "c", "d", "e", "f", "g"].map((x) => `stage:${x}`)),
    ).toHaveLength(6);
  });

  it("shows the organisation's list, else its pack's default, without a switched-off forecast", () => {
    expect(resolveDashboardKeys(["stage:tour", "forecast"], "school", ["forecast"])).toEqual([
      "stage:tour",
    ]);
    expect(resolveDashboardKeys([], "church")).toEqual([...PEOPLE_KPIS]);
  });

  it("labels each in the organisation's own words", () => {
    const w = { dealMany: "Admissions", accountMany: "Students" };
    expect(ownFigureLabel("stage", "Campus tour", w)).toBe("Admissions at Campus tour");
    expect(ownFigureLabel("sector", "Postgraduate", w)).toBe("Students in Postgraduate");
    expect(ownFigureLabel("product", "BSc Nursing", w)).toBe("Open admissions for BSc Nursing");
  });
});
