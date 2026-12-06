import { describe, expect, it } from "vitest";

import { companyOf, initialsOf, todayBriefing, type BriefingPerson } from "./service";

const p = (
  id: string,
  playKey: BriefingPerson["playKey"],
  company: string,
  reason: string,
): BriefingPerson => ({
  id,
  playKey,
  detail: `Head of IT · ${company}`,
  reason,
});

const list: BriefingPerson[] = [
  p("a", "renewals", "Chambeshi Credit Union", "Contract renews 28 Jan 2027"),
  p("b", "renewals", "Copperbelt Savings", "Contract renews 16 Jan 2027"),
  p("c", "closing_deals", "Konkola Copper Resources", "Closing this month: Fibre backbone"),
  p("d", "new_leads", "Mansa Agro", "Talk to new leads"),
];

describe("todayBriefing", () => {
  it("names renewals and closing deals still to do, and counts the list", () => {
    const b = todayBriefing(list, new Set());
    expect(b.headline).toBe("2 renewals and 1 deal closing need you today.");
    expect(b.detail).toBe(
      "Chambeshi Credit Union: contract renews 28 Jan 2027; Copperbelt Savings: contract renews 16 Jan 2027.",
    );
    expect(b).toMatchObject({ done: 0, total: 4 });
  });

  it("leaves out people already contacted today and counts them as done", () => {
    const b = todayBriefing(list, new Set(["a", "b"]));
    expect(b.headline).toBe("1 deal closing needs you today.");
    expect(b.detail.startsWith("Konkola Copper Resources: closing this month")).toBe(true);
    expect(b.done).toBe(2);
  });

  it("falls back to a count when nothing urgent is left", () => {
    expect(todayBriefing(list, new Set(["a", "b", "c"])).headline).toBe(
      "1 person is worth a message today.",
    );
  });

  it("says so when everyone was reached, and when the list is empty", () => {
    expect(todayBriefing(list, new Set(["a", "b", "c", "d"])).headline).toBe(
      "You have reached everyone on today's list.",
    );
    expect(todayBriefing([], new Set())).toMatchObject({
      headline: "Nobody needs a message today.",
      total: 0,
    });
  });

  it("never uses an em dash", () => {
    expect(JSON.stringify(todayBriefing(list, new Set()))).not.toContain("—");
  });
});

describe("companyOf and initialsOf", () => {
  it("reads the company after the last separator", () => {
    expect(companyOf("CFO · Konkola Copper Resources")).toBe("Konkola Copper Resources");
    expect(companyOf("Mansa Agro")).toBe("Mansa Agro");
  });
  it("takes two initials", () => {
    expect(initialsOf("Moses Sakala")).toBe("MS");
    expect(initialsOf("mercy  bwalya banda")).toBe("MB");
  });
});
