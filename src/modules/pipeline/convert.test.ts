import { describe, expect, it } from "vitest";

import { AppError } from "@/lib/errors";
import { parseInput } from "@/lib/validation";

import { splitContactName } from "./service";
import { convertLeadSchema } from "./types";

// E1-02: Lead -> account + opportunity (UX flow 1).

describe("splitContactName", () => {
  it("takes the first word as the first name and the rest as the last name", () => {
    expect(splitContactName("Ruth Phiri")).toEqual({ firstName: "Ruth", lastName: "Phiri" });
    expect(splitContactName("  Mary Jane  Banda ")).toEqual({
      firstName: "Mary",
      lastName: "Jane Banda",
    });
    expect(splitContactName("Chanda")).toEqual({ firstName: "Chanda", lastName: "" });
  });
});

describe("convertLeadSchema", () => {
  const base = {
    accountId: "",
    sector: "RETAIL",
    name: "Colocation",
    amount: "250,000",
    closeDate: "2027-03-31",
  };

  it("takes a new account (blank id) with a sector, and the deal", () => {
    const v = parseInput(convertLeadSchema, base);
    expect(v).toMatchObject({
      accountId: null,
      sector: "RETAIL",
      name: "Colocation",
      amount: 25_000_000,
    });
  });

  it("takes an existing account without a sector", () => {
    expect(parseInput(convertLeadSchema, { ...base, accountId: "acc1", sector: "" })).toMatchObject(
      {
        accountId: "acc1",
        sector: null,
      },
    );
  });

  it("explains a missing deal name or value", () => {
    try {
      parseInput(convertLeadSchema, { ...base, name: "", amount: "" });
      throw new Error("expected a validation error");
    } catch (e) {
      expect(e).toBeInstanceOf(AppError);
      expect((e as AppError).fields).toMatchObject({
        name: "Enter a name for the deal.",
        amount: "Enter the annual value in kwacha, like 250,000.",
      });
    }
  });
});
