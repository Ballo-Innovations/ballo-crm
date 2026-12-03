import { describe, expect, it } from "vitest";

import { leadAllowance, leadSourcePlanNeeded, planIncludesLeadSource } from "./plans";

// Lead engine spec, section 8: "all" sources on every plan, "Growth" sources on Growth and
// Enterprise, and the daily allowances per plan.
describe("lead sources by plan", () => {
  it("runs the 'all' sources on every plan", () => {
    for (const plan of ["STARTER", "GROWTH", "ENTERPRISE"] as const) {
      expect(planIncludesLeadSource(plan, "ALL")).toBe(true);
    }
  });

  it("runs Growth sources on Growth and Enterprise, not Starter", () => {
    expect(planIncludesLeadSource("STARTER", "GROWTH")).toBe(false);
    expect(planIncludesLeadSource("GROWTH", "GROWTH")).toBe(true);
    expect(planIncludesLeadSource("ENTERPRISE", "GROWTH")).toBe(true);
  });

  it("names the cheapest plan a source needs", () => {
    expect(leadSourcePlanNeeded("ALL")).toBe("STARTER");
    expect(leadSourcePlanNeeded("GROWTH")).toBe("GROWTH");
  });

  it("has the section 8 daily allowances", () => {
    expect(leadAllowance("STARTER")).toEqual({ searches: 0, fetches: 50, aiCalls: 0 });
    expect(leadAllowance("GROWTH")).toEqual({ searches: 50, fetches: 500, aiCalls: 500 });
    expect(leadAllowance("ENTERPRISE")).toEqual({ searches: 300, fetches: 3000, aiCalls: 3000 });
  });
});
