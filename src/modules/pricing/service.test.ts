import { describe, expect, it } from "vitest";

import { priceQuote, priceQuoteLine, roundNgwee, tierFor, type PricedProduct } from "./service";
import { ruleConfigSchema } from "./types";

// E15-03: the pricing spec (docs/01-product/06-pricing-spec.md). Each worked example is a test.
const K = (kwacha: number) => Math.round(kwacha * 100);

const FIBRE: PricedProduct = {
  code: "FIBRE",
  name: "Fibre",
  listPrice: K(120_000),
  setupFee: K(5_000),
  rules: [
    {
      kind: "TIER",
      tiers: [
        { minQty: 1, unitPrice: K(120_000) },
        { minQty: 5, unitPrice: K(108_000) },
        { minQty: 10, unitPrice: K(96_000) },
      ],
    },
    {
      kind: "TERM",
      steps: [
        { minMonths: 24, bps: 500 },
        { minMonths: 36, bps: 1000 },
      ],
    },
    { kind: "VOLUME", minTotal: K(1_000_000), bps: 300 },
    { kind: "BUNDLE", withCodes: ["VOICE"], bps: 500 },
  ],
};
const VOICE: PricedProduct = {
  code: "VOICE",
  name: "Voice",
  listPrice: K(18_000),
  setupFee: 0,
  rules: [],
};
const SMS: PricedProduct = {
  code: "SMS",
  name: "SMS Pack",
  listPrice: 999_999,
  setupFee: 0,
  rules: [{ kind: "TERM", steps: [{ minMonths: 12, bps: 500 }] }],
};
const CATALOGUE = [FIBRE, VOICE, SMS];

describe("the spec's worked examples", () => {
  it("1. Fibre, 1 unit, 12 months: list price plus setup, no rule listed", () => {
    const line = priceQuoteLine(FIBRE, { productCode: "FIBRE", quantity: 1, termMonths: 12 });
    expect(line).toMatchObject({ listTotal: K(120_000), applied: [], total: K(125_000) });
  });

  it("2. Fibre, 5 units, 12 months: the 5+ tier", () => {
    const line = priceQuoteLine(FIBRE, { productCode: "FIBRE", quantity: 5, termMonths: 12 });
    expect(line.listTotal).toBe(K(600_000));
    expect(line.applied).toEqual([
      { kind: "TIER", label: "5+ units at the tier price", amount: K(60_000) },
    ]);
    expect(line.unitPrice).toBe(K(108_000));
    expect(line.total).toBe(K(545_000));
  });

  it("3. Fibre, 10 units, 36 months: tier, then term, then volume", () => {
    const line = priceQuoteLine(FIBRE, { productCode: "FIBRE", quantity: 10, termMonths: 36 });
    expect(line.listTotal).toBe(K(3_600_000));
    expect(line.applied.map((r) => [r.kind, r.amount])).toEqual([
      ["TIER", K(720_000)],
      ["TERM", K(288_000)],
      ["VOLUME", K(77_760)],
    ]);
    expect(line.total).toBe(K(2_519_240));
  });

  it("4. Fibre with Voice on the quote: the bundle discount", () => {
    const quote = priceQuote(CATALOGUE, [
      { productCode: "FIBRE", quantity: 1, termMonths: 12 },
      { productCode: "VOICE", quantity: 1, termMonths: 12 },
    ]);
    expect(quote.lines[0]!.applied).toEqual([
      { kind: "BUNDLE", label: "5% bundle discount", amount: K(6_000) },
    ]);
    expect(quote.lines[0]!.total).toBe(K(119_000));
    expect(quote.lines[1]!.total).toBe(K(18_000));
    expect(quote.total).toBe(K(137_000));
  });

  it("5. Fibre, 7 units, 30 months, K1,000 by hand: manual discount comes last", () => {
    const line = priceQuoteLine(FIBRE, {
      productCode: "FIBRE",
      quantity: 7,
      termMonths: 30,
      manualDiscount: K(1_000),
    });
    expect(line.listTotal).toBe(K(2_100_000));
    expect(line.applied.map((r) => [r.kind, r.amount])).toEqual([
      ["TIER", K(210_000)],
      ["TERM", K(94_500)],
      ["VOLUME", K(53_865)],
    ]);
    expect(line.manualDiscount).toBe(K(1_000));
    expect(line.total).toBe(K(1_745_635));
  });

  it("6. Rounding: SMS Pack, 1 unit, 13 months", () => {
    const line = priceQuoteLine(SMS, { productCode: "SMS", quantity: 1, termMonths: 13 });
    expect(line.listTotal).toBe(1_083_332);
    expect(line.applied).toEqual([
      { kind: "TERM", label: "5% off for 12+ months", amount: 54_167 },
    ]);
    expect(line.total).toBe(1_029_165);
  });
});

describe("the rules around the examples", () => {
  it("rounds halves up to the ngwee", () => {
    expect(roundNgwee(10.5)).toBe(11);
    expect(roundNgwee(10.49)).toBe(10);
  });

  it("picks the highest tier reached, in any order", () => {
    const tiers = [
      { minQty: 10, unitPrice: 1 },
      { minQty: 1, unitPrice: 3 },
      { minQty: 5, unitPrice: 2 },
    ];
    expect(tierFor(tiers, 4)?.unitPrice).toBe(3);
    expect(tierFor(tiers, 12)?.unitPrice).toBe(1);
    expect(tierFor([{ minQty: 2, unitPrice: 1 }], 1)).toBeNull();
  });

  it("never takes a line below zero by hand, and never adds by hand", () => {
    const big = priceQuoteLine(VOICE, {
      productCode: "VOICE",
      quantity: 1,
      termMonths: 12,
      manualDiscount: K(99_999),
    });
    expect(big).toMatchObject({ manualDiscount: K(18_000), total: 0 });
    const negative = priceQuoteLine(VOICE, {
      productCode: "VOICE",
      quantity: 1,
      termMonths: 12,
      manualDiscount: -500,
    });
    expect(negative.total).toBe(K(18_000));
  });

  it("keeps a bundle off when a named product is missing", () => {
    const line = priceQuoteLine(FIBRE, { productCode: "FIBRE", quantity: 1, termMonths: 12 }, [
      "FIBRE",
    ]);
    expect(line.applied).toEqual([]);
  });

  it("makes quote totals the sum of the lines", () => {
    const quote = priceQuote(CATALOGUE, [
      { productCode: "FIBRE", quantity: 10, termMonths: 36, manualDiscount: 12_345 },
      { productCode: "SMS", quantity: 3, termMonths: 13 },
      { productCode: "VOICE", quantity: 2, termMonths: 24 },
    ]);
    const sum = quote.lines.reduce((s, l) => s + l.total, 0);
    expect(quote.total).toBe(sum);
    expect(quote.total).toBe(quote.listTotal - quote.discountTotal + quote.setupTotal);
  });

  it("refuses a product that is not in the catalogue", () => {
    expect(() =>
      priceQuote(CATALOGUE, [{ productCode: "NOPE", quantity: 1, termMonths: 12 }]),
    ).toThrow();
  });
});

describe("the rule form", () => {
  const errorsOf = (input: unknown) => {
    const r = ruleConfigSchema.safeParse(input);
    return r.success
      ? {}
      : Object.fromEntries(r.error.issues.map((i) => [i.path.join("."), i.message]));
  };

  it("takes kwacha and percentages and stores ngwee and basis points, tiers sorted", () => {
    expect(
      ruleConfigSchema.parse({
        kind: "TIER",
        tiers: [
          { minQty: "5", unitPrice: "108000" },
          { minQty: "1", unitPrice: "120000" },
        ],
      }),
    ).toEqual({
      kind: "TIER",
      tiers: [
        { minQty: 1, unitPrice: K(120_000) },
        { minQty: 5, unitPrice: K(108_000) },
      ],
    });
    expect(ruleConfigSchema.parse({ kind: "VOLUME", minTotal: "1000000", bps: "3" })).toEqual({
      kind: "VOLUME",
      minTotal: K(1_000_000),
      bps: 300,
    });
  });

  it("refuses overlapping tiers, a negative price and a bigger tier costing more", () => {
    expect(
      errorsOf({
        kind: "TIER",
        tiers: [
          { minQty: 5, unitPrice: 1 },
          { minQty: 5, unitPrice: 1 },
        ],
      })["tiers.1.minQty"],
    ).toBe("Two tiers start at the same quantity.");
    expect(
      errorsOf({ kind: "TIER", tiers: [{ minQty: 1, unitPrice: -1 }] })["tiers.0.unitPrice"],
    ).toBe("A price cannot be negative.");
    expect(
      errorsOf({
        kind: "TIER",
        tiers: [
          { minQty: 1, unitPrice: 10 },
          { minQty: 5, unitPrice: 20 },
        ],
      }).tiers,
    ).toBe("A bigger tier cannot cost more a unit than a smaller one.");
  });

  it("refuses a zero or over-100% discount, repeated terms and a bundle with nothing", () => {
    expect(errorsOf({ kind: "VOLUME", minTotal: 1, bps: 0 }).bps).toBe("Enter more than 0%.");
    expect(errorsOf({ kind: "VOLUME", minTotal: 1, bps: 101 }).bps).toBe("Enter 100% or less.");
    expect(
      errorsOf({
        kind: "TERM",
        steps: [
          { minMonths: 12, bps: 5 },
          { minMonths: 12, bps: 6 },
        ],
      })["steps.1.minMonths"],
    ).toBe("Two steps start at the same term.");
    expect(errorsOf({ kind: "BUNDLE", withCodes: [], bps: 5 }).withCodes).toBe(
      "Pick the products it is bundled with.",
    );
    expect(errorsOf({ kind: "SURGE" }).kind).toBe("Pick a rule kind.");
  });
});
