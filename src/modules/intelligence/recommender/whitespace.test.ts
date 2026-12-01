import { describe, expect, it } from "vitest";

import { buildWhitespaceMatrix } from "./service";
import type { AccountFacts, CatalogueProduct } from "./types";

// E5-05: the whitespace matrix (accounts x products). VSI spec: "Whitespace value = sum of
// recommended products x list price (unsold)". TC-52: owned and recommended cells are marked,
// recommended ones with their probability.

const CATALOGUE: CatalogueProduct[] = [
  {
    code: "FIB",
    name: "Dedicated Fibre Internet",
    category: "Connectivity",
    listPrice: 180_000_00,
  },
  { code: "COLO", name: "Colocation (rack)", category: "Data Centre", listPrice: 150_000_00 },
  {
    code: "DRAAS",
    name: "Disaster Recovery as a Service",
    category: "Cloud",
    listPrice: 200_000_00,
  },
  { code: "VOICE", name: "SIP Trunking / Voice", category: "Connectivity", listPrice: 48_000_00 },
];
const facts = (owned: string[], over: Partial<AccountFacts> = {}): AccountFacts => ({
  sector: "RETAIL",
  sites: 1,
  lifecycle: "ACTIVE",
  owned,
  dcTourWithin180d: false,
  demoedProducts: [],
  championExists: false,
  openEscalations: 0,
  renewalWithin90d: false,
  ...over,
});

const matrix = buildWhitespaceMatrix(
  [
    { id: "a", name: "Kafue Foods", facts: facts(["COLO", "FIB"]) },
    { id: "b", name: "Copper Home Stores", facts: facts(["COLO"], { dcTourWithin180d: true }) },
    { id: "c", name: "Zambezi Pharmacies", facts: facts([]) },
  ],
  CATALOGUE,
);

describe("buildWhitespaceMatrix", () => {
  it("has a column per catalogue product and a row per account", () => {
    expect(matrix.products.map((p) => p.code)).toEqual(["FIB", "COLO", "DRAAS", "VOICE"]);
    expect(matrix.rows.map((r) => r.name)).toEqual([
      "Copper Home Stores",
      "Kafue Foods",
      "Zambezi Pharmacies",
    ]);
  });

  it("marks owned products, recommended ones with their probability, and the rest as none", () => {
    const kafue = matrix.rows.find((r) => r.id === "a")!;
    expect(kafue.cells).toEqual([
      { code: "FIB", state: "owned" },
      { code: "COLO", state: "owned" },
      { code: "DRAAS", state: "recommended", probability: 0.55 },
      { code: "VOICE", state: "recommended", probability: 0.35 },
    ]);
    const copper = matrix.rows.find((r) => r.id === "b")!;
    expect(copper.cells).toEqual([
      { code: "FIB", state: "none" },
      { code: "COLO", state: "owned" },
      { code: "DRAAS", state: "recommended", probability: 0.7 }, // 0.55 + tour 0.15
      { code: "VOICE", state: "none" },
    ]);
    // Zambezi Pharmacies owns nothing; both of its peers have colocation (100% > 60%), so rule 6
    // recommends it at 0.40.
    expect(matrix.rows.find((r) => r.id === "c")!.cells).toEqual([
      { code: "FIB", state: "none" },
      { code: "COLO", state: "recommended", probability: 0.4 },
      { code: "DRAAS", state: "none" },
      { code: "VOICE", state: "none" },
    ]);
  });

  it("whitespace value is the list price of every recommended product", () => {
    const value = Object.fromEntries(matrix.rows.map((r) => [r.id, r.whitespaceValue]));
    expect(value).toEqual({ a: 248_000_00, b: 200_000_00, c: 150_000_00 });
    expect(matrix.whitespaceValue).toBe(598_000_00);
  });

  it("counts owners and recommendations per product", () => {
    expect(matrix.products.map((p) => [p.code, p.owned, p.recommended])).toEqual([
      ["FIB", 1, 0],
      ["COLO", 2, 1],
      ["DRAAS", 0, 2],
      ["VOICE", 0, 1],
    ]);
  });

  it("uses the other accounts as sector peers for rule 6", () => {
    // Three of the four other accounts own FIB (75% > 60%), so the fifth is recommended FIB.
    const m = buildWhitespaceMatrix(
      [
        { id: "1", name: "A", facts: facts(["FIB"]) },
        { id: "2", name: "B", facts: facts(["FIB"]) },
        { id: "3", name: "C", facts: facts(["FIB"]) },
        { id: "4", name: "D", facts: facts(["COLO"]) },
        { id: "5", name: "E", facts: facts([]) },
      ],
      CATALOGUE,
    );
    expect(m.rows.find((r) => r.id === "5")!.cells[0]).toEqual({
      code: "FIB",
      state: "recommended",
      probability: 0.4,
    });
    // D sees the same three FIB owners among its four peers.
    expect(m.rows.find((r) => r.id === "4")!.cells[0]).toMatchObject({ state: "recommended" });
  });

  it("is empty for no accounts", () => {
    expect(buildWhitespaceMatrix([], CATALOGUE)).toMatchObject({ rows: [], whitespaceValue: 0 });
  });
});
