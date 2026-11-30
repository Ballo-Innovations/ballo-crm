import { EngagementType } from "@prisma/client";
import { describe, expect, it } from "vitest";

import { eventPoints } from "@/modules/accounts/service";

import {
  accountEngagementScore,
  ENGAGEMENT_CAP,
  ENGAGEMENT_WEIGHTS,
  engagementListToQuery,
  engagementWeight,
  engagementWindowStart,
  isLoggableType,
  lusakaDate,
  occurredAtFromDate,
  pageCount,
  parseEngagementListParams,
} from "./service";
import { logEventInputSchema } from "./types";

// E3-01. The scoring spec: DC tour 25, Demo 20, Event 10, Meeting 8, Email replied 3;
// account engagement score = capped (100) sum of the account's events in the last 90 days.
const NOW = new Date("2026-11-30T10:00:00.000Z");
const DAY = 86_400_000;
const ago = (days: number) => new Date(NOW.getTime() - days * DAY);
const ev = (type: EngagementType, daysAgo = 1) => ({ type, occurredAt: ago(daysAgo) });

describe("engagement weights", () => {
  it.each([
    ["DC_TOUR", 25],
    ["DEMO", 20],
    ["EVENT", 10],
    ["MEETING", 8],
    ["EMAIL_IN", 3],
    ["CALL", 0],
    ["EMAIL_OUT", 0],
    ["SMS", 0],
    ["NOTE", 0],
  ] as const)("%s weighs %i", (type, weight) => {
    expect(engagementWeight(type)).toBe(weight);
  });

  it("has a weight for every engagement type", () => {
    expect(Object.keys(ENGAGEMENT_WEIGHTS).sort()).toEqual(Object.values(EngagementType).sort());
  });

  it("matches the points the account timeline shows (E2-05), so the two never drift", () => {
    for (const type of Object.values(EngagementType)) {
      expect(eventPoints(type), type).toBe(engagementWeight(type));
    }
  });
});

describe("accountEngagementScore", () => {
  it("is 0 with no events", () => {
    expect(accountEngagementScore([], NOW)).toBe(0);
  });

  it("sums the weights of recent events", () => {
    // TC-30: one DC tour is +25.
    expect(accountEngagementScore([ev("DC_TOUR")], NOW)).toBe(25);
    expect(
      accountEngagementScore([ev("DC_TOUR"), ev("DEMO"), ev("MEETING"), ev("EMAIL_IN")], NOW),
    ).toBe(56);
  });

  it("adds a DC tour and 2 demos to 65; a note adds nothing", () => {
    expect(accountEngagementScore([ev("DC_TOUR"), ev("DEMO"), ev("DEMO"), ev("NOTE")], NOW)).toBe(
      65,
    );
  });

  it("caps at 100", () => {
    const many = [ev("DC_TOUR"), ev("DC_TOUR"), ev("DC_TOUR"), ev("DC_TOUR"), ev("DEMO")];
    expect(accountEngagementScore(many, NOW)).toBe(ENGAGEMENT_CAP);
    expect(ENGAGEMENT_CAP).toBe(100);
  });

  it("counts events exactly 90 days old and drops older ones", () => {
    expect(engagementWindowStart(NOW)).toEqual(ago(90));
    expect(accountEngagementScore([{ type: "DEMO", occurredAt: ago(90) }], NOW)).toBe(20);
    const justOutside = new Date(ago(90).getTime() - 1);
    expect(accountEngagementScore([{ type: "DEMO", occurredAt: justOutside }], NOW)).toBe(0);
    expect(accountEngagementScore([ev("DC_TOUR", 120), ev("MEETING", 89)], NOW)).toBe(8);
  });

  it("does not count future-dated events yet", () => {
    const tomorrow = new Date(NOW.getTime() + DAY);
    expect(accountEngagementScore([{ type: "DC_TOUR", occurredAt: tomorrow }], NOW)).toBe(0);
    expect(accountEngagementScore([{ type: "DC_TOUR", occurredAt: NOW }], NOW)).toBe(25);
  });

  it("uses the injected now, not the clock", () => {
    const events = [{ type: "DC_TOUR" as const, occurredAt: new Date("2026-01-10T09:00:00Z") }];
    expect(accountEngagementScore(events, new Date("2026-02-01T00:00:00Z"))).toBe(25);
    expect(accountEngagementScore(events, new Date("2026-06-01T00:00:00Z"))).toBe(0);
  });
});

describe("logging", () => {
  it("offers DC tours, demos, events and meetings only", () => {
    expect(isLoggableType("DC_TOUR")).toBe(true);
    expect(isLoggableType("MEETING")).toBe(true);
    expect(isLoggableType("EMAIL_IN")).toBe(false);
    expect(isLoggableType("nonsense")).toBe(false);
  });

  it("reads the Lusaka calendar date", () => {
    expect(lusakaDate(new Date("2026-11-30T21:30:00Z"))).toBe("2026-11-30");
    expect(lusakaDate(new Date("2026-11-30T22:30:00Z"))).toBe("2026-12-01");
  });

  it("turns today into now, so the event counts at once", () => {
    expect(occurredAtFromDate("2026-11-30", NOW)).toEqual(NOW);
  });

  it("stores an earlier day as noon Lusaka (10:00 UTC)", () => {
    expect(occurredAtFromDate("2026-11-20", NOW)).toEqual(new Date("2026-11-20T10:00:00.000Z"));
  });

  it("rejects future and impossible dates", () => {
    expect(occurredAtFromDate("2026-12-01", NOW)).toBeNull();
    expect(occurredAtFromDate("2026-02-30", NOW)).toBeNull();
    expect(occurredAtFromDate("30/11/2026", NOW)).toBeNull();
  });

  it("validates the form: type, account, title and date are required", () => {
    const bad = logEventInputSchema.safeParse({ type: "SMS", accountId: "", title: "", date: "" });
    expect(bad.success).toBe(false);
    const paths = bad.error!.issues.map((i) => i.path[0]);
    expect(paths).toEqual(expect.arrayContaining(["type", "accountId", "title", "date"]));

    const ok = logEventInputSchema.parse({
      type: "DEMO",
      accountId: "acc1",
      contactId: "",
      opportunityId: "",
      title: " DRaaS demo ",
      productCode: "",
      date: "2026-11-30",
      body: "",
    });
    expect(ok).toEqual({
      type: "DEMO",
      accountId: "acc1",
      contactId: null,
      opportunityId: null,
      title: "DRaaS demo",
      productCode: null,
      date: "2026-11-30",
      body: null,
    });
  });
});

describe("list params", () => {
  it("parses search, known types and the page", () => {
    expect(
      parseEngagementListParams({ q: " tour ", types: "DEMO,BOGUS,DEMO,DC_TOUR", page: "3" }),
    ).toEqual({ q: "tour", types: ["DEMO", "DC_TOUR"], page: 3 });
    expect(parseEngagementListParams({ types: ["EVENT", "MEETING"], page: "-1" })).toEqual({
      q: "",
      types: ["EVENT", "MEETING"],
      page: 1,
    });
    expect(parseEngagementListParams({ q: ["a", "b"] }).q).toBe("a");
  });

  it("writes only what is set back to the URL", () => {
    expect(engagementListToQuery({ q: "", types: [], page: 1 })).toEqual({});
    expect(engagementListToQuery({ q: "x", types: ["DEMO", "EVENT"], page: 2 })).toEqual({
      q: "x",
      types: "DEMO,EVENT",
      page: "2",
    });
  });

  it("counts pages, at least one", () => {
    expect(pageCount(0)).toBe(1);
    expect(pageCount(20)).toBe(1);
    expect(pageCount(21)).toBe(2);
  });
});
