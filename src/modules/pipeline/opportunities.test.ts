import { describe, expect, it } from "vitest";

import { AppError } from "@/lib/errors";
import { parseInput } from "@/lib/validation";

import {
  DEFAULT_STAGE_PROBABILITY,
  canEditOpportunity,
  closeFields,
  formatLostReason,
  provisionalWeightedValue,
  resolveDealOwner,
} from "./service";
import { LOST_REASONS, opportunityInputSchema, stageChangeSchema } from "./types";

// E1-03, from the scoring spec's stage table and the design system's "Mark as lost" rules.

function fields(fn: () => unknown): Record<string, string> {
  try {
    fn();
  } catch (e) {
    if (e instanceof AppError) return e.fields ?? {};
    throw e;
  }
  throw new Error("expected a validation error");
}

const valid = {
  accountId: "acc1",
  name: "Colocation, 2 racks",
  amount: "1,250,000",
  closeDate: "2027-03-31",
  productCodes: "COLO,XCONN",
  competitorPresent: "false",
  budgetConfirmed: "true",
};

describe("stage probability (scoring spec, Inputs)", () => {
  it("matches the spec table", () => {
    expect(DEFAULT_STAGE_PROBABILITY).toEqual({
      QUALIFY: 0.1,
      DISCOVER: 0.25,
      PROPOSE: 0.5,
      NEGOTIATE: 0.75,
      CLOSED_WON: 1,
      CLOSED_LOST: 0,
    });
  });

  it("weights the amount by the stage, in whole ngwee", () => {
    expect(provisionalWeightedValue(100_000_00, "PROPOSE")).toBe(50_000_00);
    expect(provisionalWeightedValue(333, "DISCOVER")).toBe(83);
    expect(provisionalWeightedValue(100_000_00, "CLOSED_LOST")).toBe(0);
  });
});

describe("opportunityInputSchema", () => {
  // E12-16: the amount is read in the main unit of the organisation's currency; the mutation
  // stores it as minor units (organisations/locale.int.test.ts).
  it("reads the amount with separators in the main unit, and the flags and products", () => {
    const v = parseInput(opportunityInputSchema, valid);
    expect(v.amount).toBe(1_250_000);
    expect(v.productCodes).toEqual(["COLO", "XCONN"]);
    expect(v.competitorPresent).toBe(false);
    expect(v.budgetConfirmed).toBe(true);
    expect(v.closeDate.toISOString()).toBe("2027-03-31T00:00:00.000Z");
  });

  it("explains each bad field", () => {
    const f = fields(() =>
      parseInput(opportunityInputSchema, { ...valid, name: " ", amount: "-5", closeDate: "soon" }),
    );
    expect(f.name).toBe("Enter a name for the deal.");
    expect(f.amount).toBe("Enter the annual value, like 250,000.");
    expect(f.closeDate).toBe("Pick an expected close date.");
  });

  it("needs an account", () => {
    expect(
      fields(() => parseInput(opportunityInputSchema, { ...valid, accountId: "" })).accountId,
    ).toBe("Pick the account.");
  });
});

describe("stageChangeSchema", () => {
  it("accepts an open stage alone", () => {
    expect(parseInput(stageChangeSchema, { stage: "PROPOSE" })).toMatchObject({ stage: "PROPOSE" });
  });

  it("needs a reason to mark a deal lost", () => {
    expect(fields(() => parseInput(stageChangeSchema, { stage: "CLOSED_LOST" })).lostReason).toBe(
      "Pick a reason.",
    );
  });

  it("only takes reasons from the list", () => {
    expect(
      fields(() => parseInput(stageChangeSchema, { stage: "CLOSED_LOST", lostReason: "Bad luck" }))
        .lostReason,
    ).toBe("Pick a reason.");
  });

  // E12-17: whether the organisation has the stage is the mutation's check; the shape is the schema's.
  it("refuses something that cannot be a stage key", () => {
    expect(fields(() => parseInput(stageChangeSchema, { stage: "won stage" })).stage).toBe(
      "Pick a stage.",
    );
  });
});

describe("lost reasons (design system, Mark as lost)", () => {
  it("lists the six reasons in order", () => {
    expect(LOST_REASONS).toEqual([
      "Price",
      "Chose a competitor",
      "No budget",
      "Timing",
      "No decision",
      "Other",
    ]);
  });

  it("stores the reason with the note when there is one", () => {
    expect(formatLostReason("Price", "")).toBe("Price");
    expect(formatLostReason("Timing", "  Budget moves to Q3 ")).toBe("Timing: Budget moves to Q3");
  });
});

describe("closeFields", () => {
  const now = new Date("2026-11-29T10:00:00Z");

  it("stamps the win date when won", () => {
    expect(closeFields({ stage: "CLOSED_WON" }, now)).toEqual({ wonAt: now, lostReason: null });
  });

  it("keeps the reason when lost", () => {
    expect(closeFields({ stage: "CLOSED_LOST", lostReason: "Price", lostNote: "" }, now)).toEqual({
      wonAt: null,
      lostReason: "Price",
    });
  });

  it("clears both when reopened", () => {
    expect(closeFields({ stage: "NEGOTIATE" }, now)).toEqual({ wonAt: null, lostReason: null });
  });
});

describe("canEditOpportunity", () => {
  it("lets the owner and managers edit; not a teammate or read-only roles", () => {
    expect(
      canEditOpportunity(
        { id: "u1", organisationId: "o", role: "REP", teamId: "t" },
        { ownerId: "u1" },
      ),
    ).toBe(true);
    expect(
      canEditOpportunity(
        { id: "u2", organisationId: "o", role: "REP", teamId: "t" },
        { ownerId: "u1" },
      ),
    ).toBe(false);
    expect(
      canEditOpportunity(
        { id: "m", organisationId: "o", role: "MANAGER", teamId: null },
        { ownerId: "u1" },
      ),
    ).toBe(true);
    expect(
      canEditOpportunity(
        { id: "k", organisationId: "o", role: "MARKETING", teamId: null },
        { ownerId: "u1" },
      ),
    ).toBe(false);
  });
});

// Deal owner reassignment: managers and admins hand a deal to someone else; reps cannot.
describe("resolveDealOwner", () => {
  const rep = { id: "rep", role: "REP" as const };
  const manager = { id: "mgr", role: "MANAGER" as const };
  const admin = { id: "adm", role: "ADMIN" as const };

  it("keeps the owner when nothing is asked", () => {
    expect(resolveDealOwner(manager, "rep", undefined)).toBe("rep");
    expect(resolveDealOwner(admin, "rep", null)).toBe("rep");
  });

  it("lets a manager or admin hand the deal to someone else", () => {
    expect(resolveDealOwner(manager, "rep", "other-rep")).toBe("other-rep");
    expect(resolveDealOwner(admin, "rep", "mgr")).toBe("mgr");
  });

  it("ignores an owner a rep sends", () => {
    expect(resolveDealOwner(rep, "rep", "other-rep")).toBe("rep");
  });
});

describe("opportunityInputSchema ownerId", () => {
  const base = {
    accountId: "acc",
    name: "Colocation",
    amount: "1000",
    closeDate: "2027-01-31",
    productCodes: "",
  };

  it("is optional, and a blank means no change", () => {
    expect(parseInput(opportunityInputSchema, base).ownerId).toBeUndefined();
    expect(parseInput(opportunityInputSchema, { ...base, ownerId: "" }).ownerId).toBeUndefined();
    expect(parseInput(opportunityInputSchema, { ...base, ownerId: " u1 " }).ownerId).toBe("u1");
  });
});
