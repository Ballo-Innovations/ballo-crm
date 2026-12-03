import { describe, expect, it } from "vitest";

import { AppError } from "@/lib/errors";
import { parseInput } from "@/lib/validation";

import { resolveAccountOwner } from "./service";
import { accountInputSchema } from "./types";

// First-run audit: nothing could change an account's name, sector, tier, lifecycle or owner, so
// a fresh workspace could never make a strategic (Tier 1 or 2) account for ABM.

const valid = {
  name: "Kafue River Logistics",
  sector: "RETAIL",
  tier: "TIER2",
  lifecycle: "ACTIVE",
};

describe("accountInputSchema", () => {
  it("reads the account fields, turning blanks into null and numbers into integers", () => {
    expect(
      parseInput(accountInputSchema, {
        ...valid,
        name: "  Kafue River Logistics ",
        city: "",
        website: " kafueriver.example ",
        employees: "120",
        sites: "3",
      }),
    ).toEqual({
      name: "Kafue River Logistics",
      sector: "RETAIL",
      tier: "TIER2",
      lifecycle: "ACTIVE",
      city: null,
      website: "kafueriver.example",
      employees: 120,
      sites: 3,
    });
  });

  it("defaults sites to 1 and leaves the owner out when it is not sent", () => {
    const out = parseInput(accountInputSchema, valid);
    expect(out.sites).toBe(1);
    expect(out.employees).toBeNull();
    expect(out.ownerId).toBeUndefined();
    expect(parseInput(accountInputSchema, { ...valid, ownerId: "u1" }).ownerId).toBe("u1");
  });

  it("names each field that is wrong", () => {
    try {
      // "space!" is not a sector key at all; whether a well-formed key is one of the
      // organisation's own sectors is checked on save (E12-15, sectors.int.test.ts).
      parseInput(accountInputSchema, { name: "", sector: "space!", tier: "TIER9", sites: "0" });
      throw new Error("expected a validation error");
    } catch (e) {
      expect(e).toBeInstanceOf(AppError);
      expect(Object.keys((e as AppError).fields ?? {}).sort()).toEqual([
        "lifecycle",
        "name",
        "sector",
        "sites",
        "tier",
      ]);
    }
  });
});

describe("resolveAccountOwner", () => {
  const rep = { id: "rep", role: "REP" as const };
  const manager = { id: "mgr", role: "MANAGER" as const };

  it("lets a manager or admin hand the account to someone else", () => {
    expect(resolveAccountOwner(manager, "rep", "other")).toBe("other");
    expect(resolveAccountOwner({ id: "a", role: "ADMIN" }, "rep", "other")).toBe("other");
  });

  it("keeps the owner when nobody asks to change it, or when a rep asks", () => {
    expect(resolveAccountOwner(manager, "rep", undefined)).toBe("rep");
    expect(resolveAccountOwner(rep, "rep", "other")).toBe("rep");
  });
});
