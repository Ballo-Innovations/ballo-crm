import { describe, expect, it } from "vitest";

import { AppError } from "@/lib/errors";
import { parseInput } from "@/lib/validation";

import { closeDateLabel, missingCommitteeRoles } from "./service";
import { opportunityInputSchema } from "./types";

// E1-05: what the opportunity drawer shows.

describe("missingCommitteeRoles", () => {
  it("lists the scoring roles nobody holds yet, most important first", () => {
    expect(missingCommitteeRoles([])).toEqual([
      "ECONOMIC_BUYER",
      "CHAMPION",
      "TECHNICAL_BUYER",
      "PROCUREMENT",
    ]);
    expect(missingCommitteeRoles([{ role: "CHAMPION" }, { role: "USER" }])).toEqual([
      "ECONOMIC_BUYER",
      "TECHNICAL_BUYER",
      "PROCUREMENT",
    ]);
  });
});

describe("closeDateLabel", () => {
  const now = new Date("2026-11-30T10:00:00Z");
  it("counts down to the close date, in Lusaka days", () => {
    expect(closeDateLabel(new Date("2026-12-12T00:00:00Z"), now)).toBe("Closes in 12 days");
    expect(closeDateLabel(new Date("2026-12-01T00:00:00Z"), now)).toBe("Closes tomorrow");
    expect(closeDateLabel(new Date("2026-11-30T00:00:00Z"), now)).toBe("Closes today");
  });
  it("says how late a past close date is", () => {
    expect(closeDateLabel(new Date("2026-11-29T00:00:00Z"), now)).toBe("1 day overdue");
    expect(closeDateLabel(new Date("2026-11-20T00:00:00Z"), now)).toBe("10 days overdue");
  });
});

describe("opportunityInputSchema stage preset (Add opportunity from a column)", () => {
  const base = { accountId: "a", name: "Racks", amount: "1000", closeDate: "2027-01-31" };
  it("takes an open stage", () => {
    expect(parseInput(opportunityInputSchema, { ...base, stage: "PROPOSE" }).stage).toBe("PROPOSE");
    expect(parseInput(opportunityInputSchema, base).stage).toBeUndefined();
  });
  it("refuses to create a deal already closed", () => {
    try {
      parseInput(opportunityInputSchema, { ...base, stage: "CLOSED_WON" });
      throw new Error("expected a validation error");
    } catch (e) {
      expect(e).toBeInstanceOf(AppError);
      expect((e as AppError).fields?.stage).toBe("Pick an open stage.");
    }
  });
});
