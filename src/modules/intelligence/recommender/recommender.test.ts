import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  clampProbability,
  MODIFIERS,
  peerAdoption,
  PROBABILITY_CLAMP,
  recommend,
  recommendationTemplate,
  RULES,
  topRecommendations,
} from "./service";
import type { AccountFacts, CatalogueProduct, ModifierKey } from "./types";

// E5-01: the cross-sell rule engine. Every table below is copied from
// docs/01-product/04-cross-sell-recommender-spec.md; a spec change means a change here in the
// same PR (test strategy, rule 7).

/** The spec's product catalogue (list price in ngwee a year). */
const CATALOGUE: CatalogueProduct[] = [
  {
    code: "FIB",
    name: "Dedicated Fibre Internet",
    category: "Connectivity",
    listPrice: 180_000_00,
  },
  { code: "MPLS", name: "MPLS / SD-WAN", category: "Connectivity", listPrice: 240_000_00 },
  { code: "COLO", name: "Colocation (rack)", category: "Data Centre", listPrice: 150_000_00 },
  { code: "CLOUD", name: "Cloud Compute (IaaS)", category: "Cloud", listPrice: 120_000_00 },
  {
    code: "DRAAS",
    name: "Disaster Recovery as a Service",
    category: "Cloud",
    listPrice: 200_000_00,
  },
  { code: "BACKUP", name: "Backup as a Service", category: "Cloud", listPrice: 60_000_00 },
  { code: "MSEC", name: "Managed Security / SOC", category: "Security", listPrice: 160_000_00 },
  { code: "VOICE", name: "SIP Trunking / Voice", category: "Connectivity", listPrice: 48_000_00 },
];

const facts = (over: Partial<AccountFacts> = {}): AccountFacts => ({
  sector: "RETAIL",
  sites: 1,
  lifecycle: "ACTIVE",
  owned: [],
  dcTourWithin180d: false,
  demoedProducts: [],
  championExists: false,
  openEscalations: 0,
  renewalWithin90d: false,
  ...over,
});

const pick = (f: AccountFacts, code: string, peers = {}) =>
  recommend(f, CATALOGUE, peers).find((r) => r.productCode === code);

describe("the rule table", () => {
  it("is the spec's six rules with their base probabilities", () => {
    expect(RULES.map((r) => [r.id, r.recommend, r.p])).toEqual([
      [1, "DRAAS", 0.55],
      [2, "BACKUP", 0.6],
      [3, "MSEC", 0.5],
      [4, "MPLS", 0.45],
      [5, "VOICE", 0.35],
      [6, "*", 0.4],
    ]);
  });

  it("matches prisma/seed/recommendation-rules.json, the copy the seed ships", () => {
    const path = fileURLToPath(
      new URL("../../../../prisma/seed/recommendation-rules.json", import.meta.url),
    );
    const json = JSON.parse(readFileSync(path, "utf8")) as {
      rules: Record<string, unknown>[];
      modifiers: { key: string; delta: number }[];
      clamp: [number, number];
    };
    // The JSON spells out "lacks" for each rule; in code every rule lacks what it recommends.
    const withoutLacks = json.rules.map((rule) => {
      const rest = { ...rule };
      delete rest.lacks;
      return rest;
    });
    expect(withoutLacks).toEqual(RULES.map((r) => ({ ...r })));
    for (const r of json.rules) {
      if (r.recommend !== "*") expect(r.lacks).toEqual([r.recommend]);
    }
    expect(json.modifiers).toEqual(MODIFIERS.map((m) => ({ key: m.key, delta: m.delta })));
    expect(json.clamp).toEqual([PROBABILITY_CLAMP.min, PROBABILITY_CLAMP.max]);
  });
});

describe("rules 1 to 5", () => {
  it.each<[string, Partial<AccountFacts>, string, number, string]>([
    [
      "1: has COLO, not DRAAS",
      { owned: ["COLO"] },
      "DRAAS",
      0.55,
      "Colocation customers without disaster recovery",
    ],
    [
      "2: has CLOUD, not BACKUP",
      { owned: ["CLOUD"] },
      "BACKUP",
      0.6,
      "Cloud compute without backup",
    ],
    [
      "3: has FIB, Banking, not MSEC",
      { owned: ["FIB"], sector: "BANKING" },
      "MSEC",
      0.5,
      "Regulated sector on fibre without managed security",
    ],
    [
      "3: has FIB, Government, not MSEC",
      { owned: ["FIB"], sector: "GOVERNMENT" },
      "MSEC",
      0.5,
      "Regulated sector on fibre without managed security",
    ],
    [
      "4: has FIB, 3 sites, not MPLS",
      { owned: ["FIB"], sites: 3 },
      "MPLS",
      0.45,
      "Multi-site customer without private WAN",
    ],
    [
      "5: has any Connectivity (MPLS), not VOICE",
      { owned: ["MPLS"] },
      "VOICE",
      0.35,
      "Connectivity customer without voice",
    ],
    [
      "5: has any Connectivity (FIB), not VOICE",
      { owned: ["FIB"] },
      "VOICE",
      0.35,
      "Connectivity customer without voice",
    ],
  ])("rule %s -> recommend %s at %f", (_name, over, code, p, reason) => {
    const r = pick(facts(over), code);
    expect(r).toMatchObject({ productCode: code, probability: p, baseProbability: p });
    expect(r!.reasons).toEqual([reason]);
  });

  it.each<[string, Partial<AccountFacts>, string]>([
    ["1: already has DRAAS", { owned: ["COLO", "DRAAS"] }, "DRAAS"],
    ["1: no COLO", { owned: ["CLOUD"] }, "DRAAS"],
    ["2: already has BACKUP", { owned: ["CLOUD", "BACKUP"] }, "BACKUP"],
    ["2: no CLOUD", { owned: ["COLO"] }, "BACKUP"],
    ["3: sector is Mining", { owned: ["FIB"], sector: "MINING" }, "MSEC"],
    ["3: already has MSEC", { owned: ["FIB", "MSEC"], sector: "BANKING" }, "MSEC"],
    ["3: no FIB", { owned: ["COLO"], sector: "BANKING" }, "MSEC"],
    ["4: only 2 sites", { owned: ["FIB"], sites: 2 }, "MPLS"],
    ["4: already has MPLS", { owned: ["FIB", "MPLS"], sites: 9 }, "MPLS"],
    ["4: no FIB", { owned: ["COLO"], sites: 9 }, "MPLS"],
    ["5: already has VOICE", { owned: ["FIB", "VOICE"] }, "VOICE"],
    ["5: no Connectivity product", { owned: ["COLO", "CLOUD"] }, "VOICE"],
  ])("rule %s -> no recommendation", (_name, over, code) => {
    expect(pick(facts(over), code)).toBeUndefined();
  });

  it("an account with nothing gets nothing from rules 1 to 5", () => {
    expect(recommend(facts(), CATALOGUE)).toEqual([]);
  });
});

describe("rule 6: sector peers' adoption over 60% and the account lacks it", () => {
  it("recommends that product at 0.40", () => {
    const r = pick(facts(), "CLOUD", { CLOUD: 0.7 });
    expect(r).toMatchObject({ probability: 0.4, ruleIds: [6] });
    expect(r!.reasons).toEqual(["Sector peers have adopted this product"]);
  });

  it("needs more than 60%, not exactly 60%", () => {
    expect(pick(facts(), "CLOUD", { CLOUD: 0.6 })).toBeUndefined();
    expect(pick(facts(), "CLOUD", { CLOUD: 0.61 })).toBeDefined();
  });

  it("never recommends a product the account already has", () => {
    expect(pick(facts({ owned: ["CLOUD"] }), "CLOUD", { CLOUD: 0.9 })).toBeUndefined();
  });

  it("can recommend several products at once", () => {
    const codes = recommend(facts(), CATALOGUE, { CLOUD: 0.7, FIB: 0.8, COLO: 0.2 }).map(
      (r) => r.productCode,
    );
    expect(codes.sort()).toEqual(["CLOUD", "FIB"]);
  });

  it("when another rule recommends the same product, the higher base wins and both reasons show", () => {
    const r = pick(facts({ owned: ["COLO"] }), "DRAAS", { DRAAS: 0.75 });
    expect(r).toMatchObject({ baseProbability: 0.55, probability: 0.55, ruleIds: [1, 6] });
    expect(r!.reasons).toEqual([
      "Colocation customers without disaster recovery",
      "Sector peers have adopted this product",
    ]);
    const voice = pick(facts({ owned: ["FIB"] }), "VOICE", { VOICE: 0.9 });
    expect(voice).toMatchObject({ baseProbability: 0.4, ruleIds: [6, 5] });
  });
});

describe("modifiers (additive)", () => {
  const base = { owned: ["COLO"] }; // rule 1: DRAAS at 0.55
  it.each<[ModifierKey, Partial<AccountFacts>, number, string]>([
    [
      "dcTour180d",
      { dcTourWithin180d: true },
      0.7,
      "Attended a data-centre tour in the last 180 days (+15%)",
    ],
    [
      "demoOfProduct",
      { demoedProducts: ["DRAAS"] },
      0.75,
      "Has seen a demo of this product (+20%)",
    ],
    ["championExists", { championExists: true }, 0.6, "Has a champion on an open deal (+5%)"],
    ["atRisk", { lifecycle: "AT_RISK" }, 0.35, "Account is at risk (-20%)"],
    ["openEscalation", { openEscalations: 2 }, 0.45, "Has an open escalation (-10%)"],
    ["renewalWithin90d", { renewalWithin90d: true }, 0.65, "Contract renews within 90 days (+10%)"],
  ])("%s moves 0.55 to %f", (key, over, expected, reason) => {
    const r = pick(facts({ ...base, ...over }), "DRAAS")!;
    expect(r.probability).toBe(expected);
    expect(r.modifiers.map((m) => m.key)).toEqual([key]);
    expect(r.reasons).toEqual(["Colocation customers without disaster recovery", reason]);
  });

  it("has the spec's six deltas", () => {
    expect(Object.fromEntries(MODIFIERS.map((m) => [m.key, m.delta]))).toEqual({
      dcTour180d: 0.15,
      demoOfProduct: 0.2,
      championExists: 0.05,
      atRisk: -0.2,
      openEscalation: -0.1,
      renewalWithin90d: 0.1,
    });
  });

  it("a demo only lifts the product that was demoed (TC-41)", () => {
    const f = facts({ owned: ["COLO", "CLOUD"], demoedProducts: ["DRAAS"] });
    expect(pick(f, "DRAAS")!.probability).toBe(0.75); // 0.55 + 0.20
    expect(pick(f, "BACKUP")!.probability).toBe(0.6); // unchanged
    const without = facts({ owned: ["COLO", "CLOUD"] });
    expect(pick(f, "DRAAS")!.probability - pick(without, "DRAAS")!.probability).toBeCloseTo(
      0.2,
      10,
    );
  });

  it("several open escalations still count once", () => {
    expect(pick(facts({ ...base, openEscalations: 5 }), "DRAAS")!.probability).toBe(0.45);
  });

  it("modifiers add up", () => {
    const r = pick(
      facts({ ...base, dcTourWithin180d: true, championExists: true, openEscalations: 1 }),
      "DRAAS",
    )!;
    expect(r.probability).toBe(0.65); // 0.55 + 0.15 + 0.05 - 0.10
    expect(r.modifiers).toEqual([
      { key: "dcTour180d", delta: 0.15 },
      { key: "championExists", delta: 0.05 },
      { key: "openEscalation", delta: -0.1 },
    ]);
  });
});

describe("probabilities are clamped to 0.05 to 0.95", () => {
  it("never above 0.95", () => {
    // Rule 2 (0.60) + tour 0.15 + demo 0.20 + champion 0.05 + renewal 0.10 = 1.10
    const r = pick(
      facts({
        owned: ["CLOUD"],
        dcTourWithin180d: true,
        demoedProducts: ["BACKUP"],
        championExists: true,
        renewalWithin90d: true,
      }),
      "BACKUP",
    )!;
    expect(r.probability).toBe(0.95);
    expect(r.baseProbability).toBe(0.6);
  });

  it("never below 0.05", () => {
    // Rule 5 (0.35) - at risk 0.20 - escalation 0.10 = 0.05 (0.04999... in floating point)
    const r = pick(facts({ owned: ["FIB"], lifecycle: "AT_RISK", openEscalations: 1 }), "VOICE")!;
    expect(r.probability).toBe(0.05);
  });

  it.each([
    [-0.4, 0.05],
    [0, 0.05],
    [0.049999999, 0.05],
    [0.05, 0.05],
    [0.333, 0.33],
    [0.95, 0.95],
    [0.951, 0.95],
    [1.4, 0.95],
  ])("clampProbability(%f) = %f", (p, expected) => {
    expect(clampProbability(p)).toBe(expected);
  });

  it("every recommendation for every combination of flags stays inside the range", () => {
    const flags = [false, true];
    for (const tour of flags)
      for (const champion of flags)
        for (const renewal of flags)
          for (const lifecycle of ["ACTIVE", "AT_RISK"] as const)
            for (const escalations of [0, 1])
              for (const r of recommend(
                facts({
                  owned: ["FIB", "COLO", "CLOUD"],
                  sector: "BANKING",
                  sites: 5,
                  dcTourWithin180d: tour,
                  championExists: champion,
                  renewalWithin90d: renewal,
                  lifecycle,
                  openEscalations: escalations,
                  demoedProducts: ["DRAAS", "MSEC"],
                }),
                CATALOGUE,
                { VOICE: 0.9 },
              )) {
                expect(r.probability).toBeGreaterThanOrEqual(0.05);
                expect(r.probability).toBeLessThanOrEqual(0.95);
              }
  });
});

// E10-03: every modifier on every rule, so the deltas and the clamp hold for rule 6 too.
describe("modifiers and the clamp apply to every one of the six rules", () => {
  // [rule, facts that fire only this rule for the product, product, peers, base p]
  const RULE_SETUPS: [number, Partial<AccountFacts>, string, Record<string, number>, number][] = [
    [1, { owned: ["COLO"] }, "DRAAS", {}, 0.55],
    [2, { owned: ["CLOUD"] }, "BACKUP", {}, 0.6],
    [3, { owned: ["FIB"], sector: "BANKING" }, "MSEC", {}, 0.5],
    [4, { owned: ["FIB"], sites: 3 }, "MPLS", {}, 0.45],
    [5, { owned: ["MPLS"] }, "VOICE", {}, 0.35],
    [6, {}, "COLO", { COLO: 0.7 }, 0.4],
  ];
  const MODIFIER_FACTS: [ModifierKey, (code: string) => Partial<AccountFacts>, number][] = [
    ["dcTour180d", () => ({ dcTourWithin180d: true }), 0.15],
    ["demoOfProduct", (code) => ({ demoedProducts: [code] }), 0.2],
    ["championExists", () => ({ championExists: true }), 0.05],
    ["atRisk", () => ({ lifecycle: "AT_RISK" }), -0.2],
    ["openEscalation", () => ({ openEscalations: 1 }), -0.1],
    ["renewalWithin90d", () => ({ renewalWithin90d: true }), 0.1],
  ];
  const clamp = (p: number) => Math.round(Math.min(0.95, Math.max(0.05, p)) * 100) / 100;

  const cases = RULE_SETUPS.flatMap(([rule, over, code, peers, base]) =>
    MODIFIER_FACTS.map(
      ([key, modFacts, delta]) =>
        [
          rule,
          key,
          code,
          { ...over, ...modFacts(code) },
          peers,
          base,
          clamp(base + delta),
        ] as const,
    ),
  );

  it.each(cases)(
    "rule %i with %s: %s moves by the spec's delta",
    (rule, key, code, over, peers, base, expected) => {
      const r = pick(facts(over), code, peers)!;
      expect(r.ruleIds).toEqual([rule]);
      expect(r.baseProbability).toBe(base);
      expect(r.modifiers.map((m) => m.key)).toEqual([key]);
      expect(r.probability).toBe(expected);
    },
  );

  const allUp = (code: string): Partial<AccountFacts> => ({
    dcTourWithin180d: true,
    demoedProducts: [code],
    championExists: true,
    renewalWithin90d: true,
  });
  const allDown: Partial<AccountFacts> = { lifecycle: "AT_RISK", openEscalations: 1 };

  // Every lift: +0.50; every penalty: -0.30.
  it.each<[number, Partial<AccountFacts>, string, Record<string, number>, number, number]>([
    [1, { owned: ["COLO"] }, "DRAAS", {}, 0.95, 0.25],
    [2, { owned: ["CLOUD"] }, "BACKUP", {}, 0.95, 0.3],
    [3, { owned: ["FIB"], sector: "BANKING" }, "MSEC", {}, 0.95, 0.2],
    [4, { owned: ["FIB"], sites: 3 }, "MPLS", {}, 0.95, 0.15],
    [5, { owned: ["MPLS"] }, "VOICE", {}, 0.85, 0.05],
    [6, {}, "COLO", { COLO: 0.7 }, 0.9, 0.1],
  ])(
    "rule %i: every lift gives %s at %f, every penalty %f, inside 0.05 to 0.95",
    (_rule, over, code, peers, up, down) => {
      expect(pick(facts({ ...over, ...allUp(code) }), code, peers)!.probability).toBe(up);
      expect(pick(facts({ ...over, ...allDown }), code, peers)!.probability).toBe(down);
    },
  );
});

describe("output per account: top 3 with product, probability, estimated value and reasons", () => {
  const rich = facts({ owned: ["FIB", "COLO", "CLOUD"], sector: "BANKING", sites: 5 });

  it("orders by probability, highest first", () => {
    expect(recommend(rich, CATALOGUE).map((r) => [r.productCode, r.probability])).toEqual([
      ["BACKUP", 0.6],
      ["DRAAS", 0.55],
      ["MSEC", 0.5],
      ["MPLS", 0.45],
      ["VOICE", 0.35],
    ]);
  });

  it("keeps the top three", () => {
    expect(topRecommendations(rich, CATALOGUE).map((r) => r.productCode)).toEqual([
      "BACKUP",
      "DRAAS",
      "MSEC",
    ]);
  });

  it("estimates the value at the product's list price", () => {
    expect(pick(rich, "DRAAS")).toMatchObject({
      productName: "Disaster Recovery as a Service",
      estimatedValue: 200_000_00,
    });
  });

  it("breaks a tie on probability by the bigger value", () => {
    const f = facts({ owned: ["FIB", "COLO"], sector: "BANKING", demoedProducts: ["VOICE"] });
    // VOICE 0.35 + 0.20 = 0.55 ties with DRAAS 0.55: DRAAS (K200k) before VOICE (K48k).
    const order = recommend(f, CATALOGUE).map((r) => r.productCode);
    expect(order.indexOf("DRAAS")).toBeLessThan(order.indexOf("VOICE"));
    expect(pick(f, "VOICE")!.probability).toBe(pick(f, "DRAAS")!.probability);
  });

  it("the account with colocation and no DRaaS gets DRaaS with reasons (TC-40)", () => {
    const r = pick(facts({ owned: ["COLO", "FIB"], dcTourWithin180d: true }), "DRAAS")!;
    expect(r.probability).toBe(0.7);
    expect(r.reasons).toEqual([
      "Colocation customers without disaster recovery",
      "Attended a data-centre tour in the last 180 days (+15%)",
    ]);
  });
});

describe("peerAdoption", () => {
  it("is the share of the other accounts in the sector that have each product", () => {
    expect(peerAdoption([["FIB", "COLO"], ["FIB"], ["FIB", "CLOUD"], ["COLO"]])).toEqual({
      FIB: 0.75,
      COLO: 0.5,
      CLOUD: 0.25,
    });
  });

  it("counts a product once per account, and is empty with no peers", () => {
    expect(peerAdoption([["FIB", "FIB"], []])).toEqual({ FIB: 0.5 });
    expect(peerAdoption([])).toEqual({});
  });
});

describe("recommendationTemplate: the spec's fallback narrative", () => {
  it('reads "Recommend {product} ({p}%): {reasons joined}."', () => {
    const r = pick(facts({ owned: ["COLO"], dcTourWithin180d: true }), "DRAAS")!;
    expect(recommendationTemplate(r)).toBe(
      "Recommend Disaster Recovery as a Service (70%): Colocation customers without disaster recovery; Attended a data-centre tour in the last 180 days (+15%).",
    );
  });
});
