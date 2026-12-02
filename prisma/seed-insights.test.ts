import { describe, expect, it } from "vitest";

import { generateInsights } from "../src/modules/intelligence/insights/service";
import type { InsightSnapshot } from "../src/modules/intelligence/insights/types";
import { buildWhitespaceMatrix } from "../src/modules/intelligence/recommender/service";

import { buildDemo, demoSubscriptionStart, SEED_TODAY } from "./seed-demo";
import { seedAccounts, seedProducts } from "./seed-data";

// E5-06 and E10-02: "at least 6 insight types on seed" (TC-44). The insight rules are run over
// the seeded data itself, built into the same snapshot the app loads from the database.

const demo = buildDemo();
const catalogue = seedProducts();
const price = new Map(catalogue.map((p) => [p.code, p.listPrice]));
const accounts = [...seedAccounts(), ...demo.accounts];
const NOW = new Date(SEED_TODAY.getTime() + 12 * 60 * 60 * 1000);
const DAY = 86_400_000;

function snapshot(): InsightSnapshot {
  const facts = accounts.map((a) => {
    const events = demo.events.filter((e) => e.account === a.name);
    return {
      id: a.name,
      name: a.name,
      facts: {
        sector: a.sector,
        sites: a.sites,
        lifecycle: a.lifecycle,
        owned: a.subscriptions,
        dcTourWithin180d: events.some(
          (e) => e.type === "DC_TOUR" && NOW.getTime() - e.occurredAt.getTime() <= 180 * DAY,
        ),
        // The seed's demos carry no product code, so none counts as a demo of a product.
        demoedProducts: [],
        championExists: demo.opportunities.some(
          (o) =>
            o.account === a.name &&
            !o.stage.startsWith("CLOSED") &&
            o.committee.some((m) => m.role === "CHAMPION"),
        ),
        openEscalations: 0,
        renewalWithin90d: demo.contracts.some(
          (c) =>
            c.account === a.name &&
            (c.status === "ACTIVE" || c.status === "SIGNED") &&
            c.endDate.getTime() >= NOW.getTime() &&
            c.endDate.getTime() - NOW.getTime() <= 90 * DAY,
        ),
      },
    };
  });
  const reco = new Map<
    string,
    { whitespaceValue: number; top: { code: string; p: number } | null }
  >();
  for (const sector of new Set(accounts.map((a) => a.sector))) {
    const group = facts.filter((f) => f.facts.sector === sector);
    for (const row of buildWhitespaceMatrix(group, catalogue).rows) {
      const best = row.cells
        .flatMap((c) => (c.state === "recommended" ? [{ code: c.code, p: c.probability }] : []))
        .sort((x, y) => y.p - x.p)[0];
      reco.set(row.id, { whitespaceValue: row.whitespaceValue, top: best ?? null });
    }
  }
  const sectorOf = new Map(accounts.map((a) => [a.name, a.sector]));
  return {
    now: NOW,
    deals: demo.opportunities.map((o) => ({
      id: o.name,
      stage: o.stage,
      grade: o.grade,
      amount: o.amount,
      weightedValue: o.weightedValue,
      budgetConfirmed: o.budgetConfirmed,
      closeDate: o.closeDate,
      lastActivityAt: o.lastActivityAt,
      accountId: o.account,
      sector: sectorOf.get(o.account)!,
      hasEconomicBuyer: o.committee.some((m) => m.role === "ECONOMIC_BUYER"),
    })),
    accounts: accounts.map((a) => {
      const ends = demo.contracts
        .filter(
          (c) =>
            c.account === a.name &&
            (c.status === "ACTIVE" || c.status === "SIGNED") &&
            c.endDate.getTime() >= NOW.getTime() &&
            c.endDate.getTime() - NOW.getTime() <= 90 * DAY,
        )
        .map((c) => c.endDate.getTime())
        .sort((x, y) => x - y)[0];
      const r = reco.get(a.name);
      return {
        id: a.name,
        name: a.name,
        sector: a.sector,
        lifecycle: a.lifecycle,
        arr: a.subscriptions.reduce((n, code) => n + (price.get(code) ?? 0), 0),
        toured: demo.events.some((e) => e.account === a.name && e.type === "DC_TOUR"),
        renewsInDays: ends ? Math.ceil((ends - NOW.getTime()) / DAY) : null,
        topRecommendation: r?.top
          ? {
              productName: catalogue.find((p) => p.code === r.top!.code)!.name,
              probability: r.top.p,
            }
          : null,
        whitespaceValue: r?.whitespaceValue ?? 0,
      };
    }),
  };
}

describe("the insights the rules find in the seeded data", () => {
  const insights = generateInsights(snapshot());
  const types = new Set(insights.map((i) => i.type));

  it("has at least six insight types (TC-44)", () => {
    expect(types.size).toBeGreaterThanOrEqual(6);
  });

  it("includes the stories the demo tells", () => {
    for (const t of [
      "QUIET_HIGH_GRADE",
      "STALE_DEALS",
      "RENEWAL_CROSS_SELL",
      "TOUR_CONVERSION",
      "AT_RISK_ACCOUNT",
      "SECTOR_WHITESPACE",
      "SECTOR_PIPELINE",
    ]) {
      expect(types.has(t as never), t).toBe(true);
    }
  });

  it("the quiet high-grade insight counts the four seeded quiet Gold deals", () => {
    const quiet = insights.find((i) => i.type === "QUIET_HIGH_GRADE")!;
    expect(quiet.title).toMatch(/^[4-9] Gold or Platinum deals have had no activity in 10\+ days$/);
  });

  it("every insight has a severity, a body and a link", () => {
    for (const i of insights) {
      expect(["WARNING", "OPPORTUNITY", "INFO"]).toContain(i.severity);
      expect(i.body.length).toBeGreaterThan(10);
      expect(i.linkHref.startsWith("/")).toBe(true);
    }
  });

  it("the seed's subscription dates give the index growth to show", () => {
    const quarterStart = Date.UTC(
      SEED_TODAY.getUTCFullYear(),
      Math.floor(SEED_TODAY.getUTCMonth() / 3) * 3,
      1,
    );
    expect(demoSubscriptionStart("MINING", 0, 0).getTime()).toBeGreaterThanOrEqual(quarterStart);
    expect(demoSubscriptionStart("MINING", 0, 0).getTime()).toBeLessThanOrEqual(
      SEED_TODAY.getTime(),
    );
    expect(demoSubscriptionStart("BANKING", 1, 0).toISOString()).toBe("2025-01-01T00:00:00.000Z");
  });
});
