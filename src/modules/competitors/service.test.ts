import { describe, expect, it } from "vitest";

import {
  competitorPresentFor,
  competitorWinRates,
  headToHead,
  topCompetitorId,
  rateLabel,
  winRate,
  winRateRange,
} from "./service";
import { competitorInputSchema, dealCompetitorsSchema } from "./types";

describe("competitor present (E15-07)", () => {
  it("is derived from the named competitors: any named sets it, none clears it", () => {
    expect(competitorPresentFor([])).toBe(false);
    expect(competitorPresentFor(["c1"])).toBe(true);
    expect(competitorPresentFor(["c1", "c2"])).toBe(true);
  });
});

describe("win rates", () => {
  const deals = [
    { won: true, competitorIds: ["a"] },
    { won: false, competitorIds: ["a"] },
    { won: false, competitorIds: ["a", "b"] },
    { won: true, competitorIds: [] },
    { won: true, competitorIds: ["b"] },
  ];

  it("is won over closed, and null (a dash) when nothing closed", () => {
    expect(winRate(deals)).toEqual({ won: 3, closed: 5, rate: 0.6 });
    expect(winRate([])).toEqual({ won: 0, closed: 0, rate: null });
    expect(rateLabel(winRate([]))).toBe("-");
    expect(rateLabel(winRate(deals))).toBe("60%");
  });

  it("splits closed deals into with and without each competitor", () => {
    const rows = competitorWinRates(
      [
        { id: "b", name: "Bravo" },
        { id: "a", name: "Alpha" },
        { id: "z", name: "Zulu" },
      ],
      deals,
    );
    // Most-named first, then by name.
    expect(rows.map((r) => r.id)).toEqual(["a", "b", "z"]);
    const [a, b, z] = rows;
    expect(a!.with).toEqual({ won: 1, closed: 3, rate: 1 / 3 });
    expect(a!.without).toEqual({ won: 2, closed: 2, rate: 1 });
    expect(b!.with).toEqual({ won: 1, closed: 2, rate: 0.5 });
    expect(b!.without).toEqual({ won: 2, closed: 3, rate: 2 / 3 });
    expect(z!.with.rate).toBeNull();
    expect(z!.without).toEqual({ won: 3, closed: 5, rate: 0.6 });
    expect(rateLabel(a!.with)).toBe("33%");
  });
});

describe("win-rate range", () => {
  const now = new Date("2026-12-03T15:30:00Z");

  it("defaults to the 365 days up to and including today", () => {
    const r = winRateRange({}, now);
    expect(r.fromIso).toBe("2025-12-03");
    expect(r.toIso).toBe("2026-12-03");
    expect(r.to.toISOString()).toBe("2026-12-03T23:59:59.999Z");
  });

  it("takes the dates given, swaps them when reversed, and ignores bad ones", () => {
    expect(winRateRange({ from: "2026-01-01", to: "2026-03-31" }, now)).toMatchObject({
      fromIso: "2026-01-01",
      toIso: "2026-03-31",
    });
    expect(winRateRange({ from: "2026-03-31", to: "2026-01-01" }, now)).toMatchObject({
      fromIso: "2026-01-01",
      toIso: "2026-03-31",
    });
    expect(winRateRange({ from: "nope", to: "2026-13-45" }, now)).toMatchObject({
      fromIso: "2025-12-03",
      toIso: "2026-12-03",
    });
  });
});

describe("forms", () => {
  it("needs a name and trims the card", () => {
    expect(competitorInputSchema.safeParse({ name: " " }).success).toBe(false);
    expect(competitorInputSchema.parse({ name: " Kafue Wireless ", strengths: " Cheap " })).toEqual(
      {
        name: "Kafue Wireless",
        strengths: "Cheap",
        weaknesses: "",
        positioning: "",
        questions: "",
      },
    );
  });

  it("names up to ten competitors on a deal", () => {
    const ids = Array.from({ length: 11 }, (_, i) => `c${i}`);
    expect(dealCompetitorsSchema.safeParse({ competitorIds: ids }).success).toBe(false);
    expect(dealCompetitorsSchema.safeParse({ competitorIds: ids.slice(0, 10) }).success).toBe(true);
  });
});

describe("head to head (Insights tab)", () => {
  const d = (won: boolean, ids: string[], sector: string, lostReason: string | null = null) => ({
    won,
    competitorIds: ids,
    sector,
    lostReason,
  });
  const deals = [
    d(true, ["x"], "BANKING"),
    d(true, ["x"], "BANKING"),
    d(false, ["x"], "BANKING", "Price"),
    d(false, ["x", "y"], "MINING", "Price"),
    d(true, ["x"], "MINING"),
    d(false, ["x"], "MINING", "No budget"),
    d(false, ["y"], "MINING", "Timing"),
    d(true, [], "RETAIL"),
  ];

  it("counts deals met and won against the competitor, by sector, and the top loss reason", () => {
    const h = headToHead("x", deals);
    expect(h.met).toEqual({ won: 3, closed: 6, rate: 0.5 });
    expect(h.bySector).toEqual([
      { sector: "BANKING", won: 2, closed: 3, rate: 2 / 3 },
      { sector: "MINING", won: 1, closed: 3, rate: 1 / 3 },
    ]);
    expect(h.topLossReason).toEqual({ reason: "Price", count: 2 });
  });

  it("leaves the loss reason out when none was recorded", () => {
    const h = headToHead("x", [d(false, ["x"], "MINING"), d(true, ["x"], "MINING")]);
    expect(h.topLossReason).toBeNull();
  });

  it("picks the competitor met most often, or none when none was met", () => {
    expect(topCompetitorId(deals)).toBe("x");
    expect(topCompetitorId([d(true, [], "RETAIL")])).toBeNull();
  });
});
