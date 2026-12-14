import { Plan } from "@prisma/client";
import { describe, expect, it } from "vitest";

import { formatZMW } from "./money";
import {
  PLAN_COMPARISON,
  PLAN_ORDER,
  PLANS,
  planAllows,
  planFromParam,
  planPriceLabel,
  seatLimit,
  TRIAL_DAYS,
} from "./plans";

// Pricing and plan limits (SaaS): one table drives the pricing page, the seat limit on invites
// and the two feature gates (Brutus AI text, API keys and webhooks). Prices are integer ngwee.

describe("plans", () => {
  it("defines every plan in the Prisma enum, cheapest first", () => {
    expect(Object.keys(PLANS).sort()).toEqual(Object.values(Plan).sort());
    expect(PLAN_ORDER).toEqual(["STARTER", "GROWTH", "ENTERPRISE"]);
  });

  it("prices Starter at K450 and Growth at K950 per user per month, in ngwee", () => {
    expect(PLANS.STARTER.pricePerSeat).toBe(45_000);
    expect(PLANS.GROWTH.pricePerSeat).toBe(95_000);
    expect(formatZMW(PLANS.STARTER.pricePerSeat!)).toBe("K450");
    expect(formatZMW(PLANS.GROWTH.pricePerSeat!)).toBe("K950");
  });

  it("has no listed price for Enterprise", () => {
    expect(PLANS.ENTERPRISE.pricePerSeat).toBeNull();
    expect(planPriceLabel("ENTERPRISE")).toBe("Talk to us");
    expect(planPriceLabel("STARTER")).toBe("K450");
  });

  it("limits seats: 5 on Starter, 25 on Growth, none on Enterprise", () => {
    expect(seatLimit("STARTER")).toBe(5);
    expect(seatLimit("GROWTH")).toBe(25);
    expect(seatLimit("ENTERPRISE")).toBeNull();
  });

  it("keeps Brutus AI text and the API off Starter only", () => {
    expect(planAllows("STARTER", "ai")).toBe(false);
    expect(planAllows("STARTER", "api")).toBe(false);
    for (const plan of ["GROWTH", "ENTERPRISE"] as const) {
      expect(planAllows(plan, "ai")).toBe(true);
      expect(planAllows(plan, "api")).toBe(true);
    }
  });

  it("recommends Growth and only Growth", () => {
    expect(PLAN_ORDER.filter((plan) => PLANS[plan].recommended)).toEqual(["GROWTH"]);
  });

  it("gives every plan a 14-day trial", () => {
    expect(TRIAL_DAYS).toBe(14);
  });

  it("sends the self-serve plans to signup and Enterprise to sales", () => {
    expect(PLANS.STARTER.href).toBe("/signup?plan=starter");
    expect(PLANS.GROWTH.href).toBe("/signup?plan=growth");
    expect(PLANS.ENTERPRISE.href).toBe("/enquiry");
  });

  it("reads the plan from the signup link, defaulting to Starter", () => {
    expect(planFromParam("growth")).toBe("GROWTH");
    expect(planFromParam("STARTER")).toBe("STARTER");
    expect(planFromParam("enterprise")).toBe("STARTER"); // not self-serve
    expect(planFromParam("nonsense")).toBe("STARTER");
    expect(planFromParam(undefined)).toBe("STARTER");
  });

  it("never uses an em dash in plan copy", () => {
    expect(JSON.stringify(PLANS)).not.toContain("—");
  });
});

// E12-12: every row of the comparison table is true of the product. The gates themselves are
// proved against a database in plan-gates.int.test.ts; this holds the table to them.
describe("plan comparison (E12-12)", () => {
  const rows = PLAN_COMPARISON.flatMap((g) => g.rows);
  const row = (label: string) => {
    const found = rows.find((r) => r.label === label);
    if (!found) throw new Error(`No comparison row "${label}"`);
    return found.values;
  };

  it("lists the screens every plan includes for every plan", () => {
    for (const label of [
      "Forecast",
      "Account-based marketing",
      "Contracts",
      "Cross-sell recommendations",
    ]) {
      expect(row(label), label).toEqual({ STARTER: true, GROWTH: true, ENTERPRISE: true });
    }
  });

  it("says wording is standard on Starter and by Brutus from Growth, as the gate does", () => {
    for (const label of ["Score explanations", "Recommendation wording"]) {
      for (const plan of PLAN_ORDER) {
        expect(row(label)[plan], `${label} on ${plan}`).toBe(
          planAllows(plan, "ai") ? "Brutus AI" : "Standard wording",
        );
      }
    }
  });

  it("says API keys and webhooks start at Growth, as the gate does", () => {
    for (const plan of PLAN_ORDER) {
      expect(row("API keys and webhooks")[plan], plan).toBe(planAllows(plan, "api"));
    }
  });

  it("gives every row a value for every plan", () => {
    for (const r of rows) {
      expect(Object.keys(r.values).sort(), r.label).toEqual([...PLAN_ORDER].sort());
    }
  });
});
