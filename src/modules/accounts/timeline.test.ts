import { describe, expect, it } from "vitest";

import { eventPoints, groupTimeline, parseEventTypes } from "./service";

// E2-05: the account timeline - every EngagementEvent, newest first, grouped This week /
// Last week / by month (design system, "Activity timeline"), filterable by type.

describe("eventPoints", () => {
  it("uses the scoring spec's engagement weights", () => {
    expect(eventPoints("DC_TOUR")).toBe(25);
    expect(eventPoints("DEMO")).toBe(20);
    expect(eventPoints("EVENT")).toBe(10);
    expect(eventPoints("MEETING")).toBe(8);
    expect(eventPoints("EMAIL_IN")).toBe(3); // "email replied"
  });

  it("gives nothing for events that do not move engagement", () => {
    for (const t of ["CALL", "EMAIL_OUT", "SMS", "NOTE"] as const) expect(eventPoints(t)).toBe(0);
  });
});

describe("parseEventTypes", () => {
  it("reads a comma list of known types, each once", () => {
    expect(parseEventTypes("DEMO,MEETING,DEMO")).toEqual(["DEMO", "MEETING"]);
  });

  it("ignores unknown values and missing input", () => {
    expect(parseEventTypes("DEMO,PARTY")).toEqual(["DEMO"]);
    expect(parseEventTypes(undefined)).toEqual([]);
  });
});

describe("groupTimeline", () => {
  // Thursday 26 Nov 2026, 12:00 Lusaka. This week starts Monday 23 Nov (Lusaka).
  const now = new Date("2026-11-26T10:00:00Z");
  const ev = (id: string, iso: string) => ({ id, occurredAt: new Date(iso) });

  it("groups newest first into This week, Last week, then months", () => {
    const groups = groupTimeline(
      [
        ev("oct", "2026-10-05T09:00:00Z"),
        ev("thisweek-mon", "2026-11-23T06:00:00Z"),
        ev("lastweek", "2026-11-18T09:00:00Z"),
        ev("thisweek-thu", "2026-11-26T08:00:00Z"),
        ev("nov-early", "2026-11-02T09:00:00Z"),
        ev("last-year", "2025-12-15T09:00:00Z"),
      ],
      now,
    );
    expect(groups.map((g) => [g.label, g.items.map((i) => i.id)])).toEqual([
      ["This week", ["thisweek-thu", "thisweek-mon"]],
      ["Last week", ["lastweek"]],
      ["November 2026", ["nov-early"]],
      ["October 2026", ["oct"]],
      ["December 2025", ["last-year"]],
    ]);
  });

  it("counts Sunday night as last week and Monday after midnight Lusaka as this week", () => {
    const groups = groupTimeline(
      [ev("sun-late", "2026-11-22T21:30:00Z"), ev("mon-early", "2026-11-22T22:30:00Z")],
      now,
    );
    expect(groups.map((g) => [g.label, g.items.map((i) => i.id)])).toEqual([
      ["This week", ["mon-early"]],
      ["Last week", ["sun-late"]],
    ]);
  });

  it("returns no groups for no events", () => {
    expect(groupTimeline([], now)).toEqual([]);
  });
});
