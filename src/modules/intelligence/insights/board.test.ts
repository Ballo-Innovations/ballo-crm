import { describe, expect, it } from "vitest";

import { groupInsightsByAccount, insightsBriefing, weekSummary } from "./board";

// Insights tab (design E): insights grouped under their account, this week against last week,
// and the Brutus briefing sentence. Every name and number comes from the data given.

const NOW = new Date("2026-12-06T08:00:00Z");
const DAY = 86_400_000;
const ago = (n: number) => new Date(NOW.getTime() - n * DAY);

let n = 0;
const ins = (
  accountId: string | null,
  severity: "WARNING" | "OPPORTUNITY" | "INFO" = "WARNING",
  createdAt = ago(1),
) => ({ id: `i${++n}`, accountId, severity, createdAt, title: `Insight ${n}` });

const accounts = new Map([
  ["a", { id: "a", name: "Kafue Logistics", sector: "LOGISTICS", atStake: 5_000_000 }],
  ["b", { id: "b", name: "Mansa Agro", sector: "AGRICULTURE", atStake: 9_000_000 }],
  ["c", { id: "c", name: "Chambeshi Credit", sector: "BANKING", atStake: 0 }],
  ["d", { id: "d", name: "Alpha Mining", sector: "MINING", atStake: 0 }],
]);
const money = (v: number) => `K${v / 100}`;

describe("grouping insights by account", () => {
  it("puts each insight under its account, most money at stake first, and the rest across the business", () => {
    const items = [ins("a"), ins(null, "INFO"), ins("b", "OPPORTUNITY"), ins("a", "INFO")];
    const { groups, across } = groupInsightsByAccount(items, accounts);
    expect(groups.map((g) => g.account.name)).toEqual(["Mansa Agro", "Kafue Logistics"]);
    expect(groups[1]!.items.map((i) => i.id)).toEqual([items[0]!.id, items[3]!.id]);
    expect(across.map((i) => i.id)).toEqual([items[1]!.id]);
  });

  it("with no money at stake, ranks by warnings, then insights, then name", () => {
    const items = [ins("d", "INFO"), ins("c"), ins("d", "INFO")];
    const { groups } = groupInsightsByAccount(items, accounts);
    expect(groups.map((g) => g.account.name)).toEqual(["Chambeshi Credit", "Alpha Mining"]);
    expect(groups[0]!.warnings).toBe(1);
  });

  it("an insight whose account is not known goes across the business, never under a made-up name", () => {
    const { groups, across } = groupInsightsByAccount([ins("zzz")], accounts);
    expect(groups).toEqual([]);
    expect(across).toHaveLength(1);
  });
});

describe("this week against last week", () => {
  it("counts open insights by severity, new this week, still open from before, and dismissed", () => {
    const items = [
      ins("a", "WARNING", ago(1)),
      ins("a", "OPPORTUNITY", ago(6)),
      ins("b", "INFO", ago(8)),
      ins(null, "WARNING", ago(30)),
    ];
    const w = weekSummary(items, 3, NOW);
    expect(w.open).toEqual({ WARNING: 2, OPPORTUNITY: 1, INFO: 1 });
    expect(w.total).toBe(4);
    expect(w.newThisWeek).toBe(2);
    expect(w.carriedOver).toBe(2);
    expect(w.dismissedThisWeek).toBe(3);
    expect(w.since.toISOString()).toBe(ago(7).toISOString());
  });

  it("is all zeros with nothing open", () => {
    expect(weekSummary([], 0, NOW)).toMatchObject({ total: 0, newThisWeek: 0, carriedOver: 0 });
  });
});

describe("the briefing sentence", () => {
  it("names the account with the most money at stake and its amount", () => {
    const items = [ins("a"), ins("b", "OPPORTUNITY"), ins("b"), ins(null, "INFO", ago(10))];
    const { groups, across } = groupInsightsByAccount(items, accounts);
    const b = insightsBriefing(groups, across, weekSummary(items, 1, NOW), money);
    expect(b.headline).toBe(
      "Mansa Agro has the most at stake: K90000 in open deals, with 2 insights.",
    );
    expect(b.detail).toBe(
      "4 open insights on 2 accounts and across the business: 2 warnings, 1 opportunity, 1 for information. 3 new this week, 1 dismissed.",
    );
  });

  it("without money at stake, names the account with the most flags", () => {
    const items = [ins("c"), ins("c", "INFO")];
    const { groups, across } = groupInsightsByAccount(items, accounts);
    const b = insightsBriefing(groups, across, weekSummary(items, 0, NOW), money);
    expect(b.headline).toBe("Chambeshi Credit has the most flags: 2 insights.");
  });

  it("with only business-wide insights, says how many", () => {
    const items = [ins(null, "INFO")];
    const { groups, across } = groupInsightsByAccount(items, accounts);
    const b = insightsBriefing(groups, across, weekSummary(items, 0, NOW), money);
    expect(b.headline).toBe("1 insight across the business, none on a single account.");
  });

  it("with nothing open, says so", () => {
    const b = insightsBriefing([], [], weekSummary([], 2, NOW), money);
    expect(b.headline).toBe("Nothing is flagged right now.");
    expect(b.detail).toBe("No open insights. 0 new this week, 2 dismissed.");
  });

  // Page review: the briefing speaks the organisation's words, not "deals" and "accounts".
  const school = {
    account: { one: "family", many: "families" },
    deals: "admissions",
    scope: "admissions, families, activities and enrolment agreements",
  };

  it("in the organisation's words, names its own records", () => {
    const items = [ins("a"), ins("b", "OPPORTUNITY"), ins("b"), ins(null, "INFO", ago(10))];
    const { groups, across } = groupInsightsByAccount(items, accounts);
    const b = insightsBriefing(groups, across, weekSummary(items, 1, NOW), money, school);
    expect(b.headline).toBe(
      "Mansa Agro has the most at stake: K90000 in open admissions, with 2 insights.",
    );
    expect(b.detail).toBe(
      "4 open insights on 2 families and across the business: 2 warnings, 1 opportunity, 1 for information. 3 new this week, 1 dismissed.",
    );
  });

  it("in the organisation's words, one record and business-wide insights read right too", () => {
    const one = [ins("c")];
    const single = groupInsightsByAccount(one, accounts);
    expect(
      insightsBriefing(single.groups, single.across, weekSummary(one, 0, NOW), money, school)
        .detail,
    ).toMatch(/^1 open insight on 1 family: /);
    const wide = [ins(null, "INFO")];
    const { groups, across } = groupInsightsByAccount(wide, accounts);
    expect(
      insightsBriefing(groups, across, weekSummary(wide, 0, NOW), money, school).headline,
    ).toBe("1 insight across the business, none on a single family.");
  });
});
