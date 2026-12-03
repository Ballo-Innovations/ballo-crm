import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { recommend, RULES } from "../recommender/service";
import type { AccountFacts, CatalogueProduct } from "../recommender/types";
import {
  acceptDraftRules,
  defaultRuleInputs,
  describeConditions,
  nextRuleNumber,
  ruleProblems,
  ruleReferenceErrors,
  toEngineRule,
} from "./service";
import { ruleInputSchema, type RuleInput, type RuleReferences } from "./types";

// E12-20: each organisation's own recommendation rules. Acceptance criteria and the tests here:
// - rules refer to the organisation's own product codes and sector keys -> ruleReferenceErrors
// - the recommender spec's tables stay the default set -> defaultRuleInputs, toEngineRule
// - the existing demo organisation keeps its rules (migration) -> "the migration" block
// - onboarding drafts rules with the same accept-or-template safety -> acceptDraftRules
// - probabilities and reasons come only from the organisation's own rules -> "the engine" block

const SPEC_CATALOGUE: CatalogueProduct[] = [
  { code: "FIB", name: "Dedicated Fibre Internet", category: "Connectivity", listPrice: 1 },
  { code: "MPLS", name: "MPLS / SD-WAN", category: "Connectivity", listPrice: 1 },
  { code: "COLO", name: "Colocation (rack)", category: "Data Centre", listPrice: 1 },
  { code: "CLOUD", name: "Cloud Compute (IaaS)", category: "Cloud", listPrice: 1 },
  { code: "DRAAS", name: "Disaster Recovery as a Service", category: "Cloud", listPrice: 1 },
  { code: "BACKUP", name: "Backup as a Service", category: "Cloud", listPrice: 1 },
  { code: "MSEC", name: "Managed Security / SOC", category: "Security", listPrice: 1 },
  { code: "VOICE", name: "SIP Trunking / Voice", category: "Connectivity", listPrice: 1 },
];
const SPEC_SECTORS = ["BANKING", "MINING", "GOVERNMENT", "RETAIL"];

const input = (over: Partial<RuleInput> = {}): RuleInput =>
  ruleInputSchema.parse({
    recommend: "DRAAS",
    has: ["COLO"],
    probability: 0.5,
    reason: "Why",
    ...over,
  });

const refs = (over: Partial<RuleReferences> = {}): RuleReferences => ({
  productCodes: new Set(SPEC_CATALOGUE.map((p) => p.code)),
  categories: new Set(SPEC_CATALOGUE.map((p) => p.category)),
  sectorKeys: new Set(SPEC_SECTORS),
  ...over,
});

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

describe("the rule form's checks (shape)", () => {
  const issues = (raw: Record<string, unknown>) => {
    const r = ruleInputSchema.safeParse({ probability: 0.5, reason: "Because", ...raw });
    return r.success
      ? {}
      : Object.fromEntries(r.error.issues.map((i) => [i.path.join("."), i.message]));
  };

  it("accepts a plain rule and fills the optional parts", () => {
    expect(input()).toEqual({
      recommend: "DRAAS",
      has: ["COLO"],
      hasCategory: null,
      sectors: [],
      minSites: null,
      peerAdoptionAbove: null,
      probability: 0.5,
      reason: "Why",
      enabled: true,
    });
  });

  it("keeps the base probability inside 5% to 95%", () => {
    expect(issues({ recommend: "X", has: ["Y"], probability: 0.01 }).probability).toMatch(
      /5% and 95%/,
    );
    expect(issues({ recommend: "X", has: ["Y"], probability: 0.99 }).probability).toMatch(
      /5% and 95%/,
    );
  });

  it("refuses a rule that requires the product it recommends", () => {
    expect(issues({ recommend: "COLO", has: ["COLO"] }).has).toMatch(/cannot require/);
  });

  it("refuses a rule with no condition at all", () => {
    expect(issues({ recommend: "COLO" }).has).toMatch(/at least one condition/);
  });

  it("needs a peer share for 'any product peers have', and only there", () => {
    expect(issues({ recommend: "*" }).peerAdoptionAbove).toMatch(/share of sector peers/);
    expect(issues({ recommend: "*", peerAdoptionAbove: 0.6 })).toEqual({});
    expect(
      issues({ recommend: "COLO", has: ["FIB"], peerAdoptionAbove: 0.6 }).peerAdoptionAbove,
    ).toBeDefined();
  });

  it("refuses a reason that is empty or too long", () => {
    expect(issues({ recommend: "X", has: ["Y"], reason: " " }).reason).toBeDefined();
    expect(issues({ recommend: "X", has: ["Y"], reason: "x".repeat(121) }).reason).toBeDefined();
  });
});

describe("a rule names only what the organisation has", () => {
  it("passes when every product, the category and every sector exist", () => {
    expect(
      ruleReferenceErrors(
        input({
          has: ["FIB"],
          hasCategory: "Connectivity",
          sectors: ["BANKING"],
          recommend: "MSEC",
        }),
        refs(),
      ),
    ).toEqual({});
  });

  it("names the field of each thing the organisation does not have", () => {
    const errors = ruleReferenceErrors(
      input({
        has: ["FIB", "GHOST"],
        hasCategory: "Catering",
        sectors: ["FARMING"],
        recommend: "NOPE",
      }),
      refs(),
    );
    expect(errors.recommend).toMatch(/NOPE/);
    expect(errors.has).toMatch(/GHOST/);
    expect(errors.hasCategory).toMatch(/Catering/);
    expect(errors.sectors).toMatch(/FARMING/);
  });

  it("does not ask for a product when the rule recommends any product peers have", () => {
    expect(
      ruleReferenceErrors(input({ recommend: "*", has: [], peerAdoptionAbove: 0.6 }), refs()),
    ).toEqual({});
  });

  it("lists the problems of a stored rule in words, for Settings", () => {
    const row = {
      ...input({ has: ["FIB"], recommend: "MSEC", hasCategory: "Connectivity" }),
      id: "r",
      number: 3,
    };
    expect(ruleProblems(row, refs())).toEqual([]);
    expect(
      ruleProblems(row, refs({ productCodes: new Set(["MSEC"]), categories: new Set() })),
    ).toEqual([
      "FIB is no longer in your catalogue.",
      "No product is in the category Connectivity any more.",
    ]);
    const inSector = { ...row, sectors: ["BANKING"] };
    expect(ruleProblems(inSector, refs({ sectorKeys: new Set() }))).toEqual([
      "The sector BANKING no longer exists.",
    ]);
  });
});

describe("the default set is the spec's six rules", () => {
  it("gives an organisation with the spec's catalogue all six, numbered 1 to 6", () => {
    const rules = defaultRuleInputs(SPEC_CATALOGUE, SPEC_SECTORS);
    expect(rules.map((r) => r.number)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(
      rules.map((r) => toEngineRule({ ...r.input, id: `r${r.number}`, number: r.number })),
    ).toEqual(RULES.map((r) => ({ ...r })));
  });

  it("leaves out a rule naming a product the organisation does not have", () => {
    const noColo = SPEC_CATALOGUE.filter((p) => p.code !== "COLO");
    expect(defaultRuleInputs(noColo, SPEC_SECTORS).map((r) => r.number)).toEqual([2, 3, 4, 5, 6]);
  });

  it("keeps only the sectors the organisation has, and drops rule 3 with none of them", () => {
    const banksOnly = defaultRuleInputs(SPEC_CATALOGUE, ["BANKING"]);
    expect(banksOnly.find((r) => r.number === 3)!.input.sectors).toEqual(["BANKING"]);
    expect(defaultRuleInputs(SPEC_CATALOGUE, ["RETAIL"]).map((r) => r.number)).not.toContain(3);
  });

  it("needs a product in the Connectivity category for rule 5", () => {
    const recategorised = SPEC_CATALOGUE.map((p) =>
      p.category === "Connectivity" ? { ...p, category: "Network" } : p,
    );
    expect(defaultRuleInputs(recategorised, SPEC_SECTORS).map((r) => r.number)).not.toContain(5);
  });

  it("gives an organisation with no products no rules at all", () => {
    expect(defaultRuleInputs([], SPEC_SECTORS)).toEqual([]);
  });

  it("is what the migration writes (the two are held together here)", () => {
    const sql = readFileSync(
      fileURLToPath(
        new URL(
          "../../../../prisma/migrations/20261203190000_recommendation_rules/migration.sql",
          import.meta.url,
        ),
      ),
      "utf8",
    );
    const rows = [
      ...sql.matchAll(/^\s+\((\d), .*'([A-Z*]+)', ([\d.]+)(?:::DOUBLE PRECISION)?, '([^']+)'\)/gm),
    ].map((m) => [Number(m[1]), m[2], Number(m[3]), m[4]]);
    expect(rows).toEqual(RULES.map((r) => [r.id, r.recommend, r.p, r.reason]));
  });
});

describe("the engine runs only the organisation's own rules", () => {
  const BAKERY: CatalogueProduct[] = [
    { code: "BREAD", name: "Daily bread supply", category: "Bakery", listPrice: 12_000_00 },
    { code: "CAKE", name: "Celebration cakes", category: "Bakery", listPrice: 8_000_00 },
  ];
  const bakeryRule = toEngineRule({
    ...input({
      has: ["BREAD"],
      recommend: "CAKE",
      probability: 0.3,
      reason: "Bread buyers order cakes",
    }),
    id: "x",
    number: 1,
  });

  it("recommends from the organisation's rule, with its probability and reason", () => {
    const [r] = recommend(facts({ owned: ["BREAD"] }), BAKERY, {}, [bakeryRule]);
    expect(r).toMatchObject({ productCode: "CAKE", probability: 0.3, ruleIds: [1] });
    expect(r!.reasons).toEqual(["Bread buyers order cakes"]);
  });

  it("gives nothing when the organisation has no rules", () => {
    expect(recommend(facts({ owned: ["COLO"] }), SPEC_CATALOGUE, { CLOUD: 0.9 }, [])).toEqual([]);
  });

  it("treats a stored rule's empty sector list as any sector", () => {
    const stored = toEngineRule({ ...input({ sectors: [] }), id: "y", number: 9 });
    expect(stored.sectors).toBeUndefined();
    expect(
      recommend(facts({ owned: ["COLO"], sector: "MINING" }), SPEC_CATALOGUE, {}, [stored]),
    ).toHaveLength(1);
  });
});

describe("rule numbers", () => {
  it("are one more than the highest, never reusing a number", () => {
    expect(nextRuleNumber([])).toBe(1);
    expect(nextRuleNumber([1, 2, 6])).toBe(7);
  });
});

describe("describeConditions", () => {
  const names = {
    products: new Map(SPEC_CATALOGUE.map((p) => [p.code, p.name])),
    sectors: new Map([
      ["BANKING", "Banking"],
      ["GOVERNMENT", "Government"],
    ]),
  };

  it("reads a rule's conditions in words", () => {
    expect(
      describeConditions(
        input({ has: ["FIB"], sectors: ["BANKING", "GOVERNMENT"], minSites: 3, recommend: "MSEC" }),
        names,
      ),
    ).toBe("Has Dedicated Fibre Internet · Banking or Government · 3+ sites");
    expect(
      describeConditions(input({ has: [], hasCategory: "Cloud", recommend: "COLO" }), names),
    ).toBe("Has any Cloud product");
    expect(
      describeConditions(input({ recommend: "*", has: [], peerAdoptionAbove: 0.6 }), names),
    ).toBe("More than 60% of sector peers have it");
  });
});

describe("onboarding: Brutus's drafted rules (accept or drop, never trusted)", () => {
  const products = [
    { code: "BREAD", category: "Bakery" },
    { code: "CAKE", category: "Bakery" },
  ];

  it("turns percentages into probabilities and keeps a rule that names the drafted products", () => {
    const out = acceptDraftRules(
      [{ has: ["bread"], recommend: "CAKE", probability: 30, reason: "Bread buyers order cakes" }],
      products,
    );
    expect(out).toEqual({
      ok: true,
      rules: [
        {
          recommend: "CAKE",
          has: ["BREAD"],
          hasCategory: null,
          sectors: [],
          minSites: null,
          peerAdoptionAbove: null,
          probability: 0.3,
          reason: "Bread buyers order cakes",
          enabled: true,
        },
      ],
    });
  });

  it("drops a rule naming a product or category the draft does not have, or breaking a rule", () => {
    const out = acceptDraftRules(
      [
        { has: ["FIB"], recommend: "CAKE", probability: 30, reason: "Unknown product" },
        { hasCategory: "Telecom", recommend: "CAKE", probability: 30, reason: "Unknown category" },
        { has: ["CAKE"], recommend: "CAKE", probability: 30, reason: "Requires itself" },
        { has: ["BREAD"], recommend: "CAKE", probability: 300, reason: "Out of range" },
        { has: ["BREAD"], recommend: "CAKE", probability: 40, reason: "Good" },
      ],
      products,
    );
    expect(out.ok && out.rules.map((r) => r.reason)).toEqual(["Good"]);
  });

  it("never takes sectors or peer rules from a draft, and keeps at most eight", () => {
    const many = Array.from({ length: 12 }, (_, i) => ({
      has: ["BREAD"],
      recommend: "CAKE",
      sectors: ["BANKING"],
      probability: 20 + i,
      reason: `Rule ${i}`,
    }));
    const out = acceptDraftRules(
      [...many, { recommend: "*", peerAdoptionAbove: 60, probability: 40, reason: "Peers" }],
      products,
    );
    expect(out.ok && out.rules).toHaveLength(8);
    expect(out.ok && out.rules.every((r) => r.sectors.length === 0 && r.recommend !== "*")).toBe(
      true,
    );
  });

  it("is empty when the reply has no rules", () => {
    expect(acceptDraftRules(undefined, products)).toEqual({ ok: true, rules: [] });
  });

  it("rejects a reply whose rules are not a list of objects, so the template is used", () => {
    expect(acceptDraftRules("rules", products).ok).toBe(false);
    expect(acceptDraftRules([42], products).ok).toBe(false);
  });
});
