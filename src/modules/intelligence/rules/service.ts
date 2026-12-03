// intelligence module, rules - each organisation's own cross-sell rules (E12-20).
//
// Pure business logic - no DB access, no I/O. Unit tests: `service.test.ts`.

import { RULES } from "../recommender/service";
import type { Rule } from "../recommender/types";
import {
  ANY_PEER_PRODUCT,
  MAX_DRAFT_RULES,
  ruleInputSchema,
  type RuleInput,
  type RuleReferences,
  type RuleRow,
} from "./types";

/** A stored rule as the engine reads it: empty lists and nulls are left out. */
export function toEngineRule(row: RuleInput & { number: number }): Rule {
  return {
    id: row.number,
    ...(row.has.length ? { has: row.has } : {}),
    ...(row.hasCategory ? { hasCategory: row.hasCategory } : {}),
    ...(row.sectors.length ? { sectors: row.sectors } : {}),
    ...(row.minSites !== null ? { minSites: row.minSites } : {}),
    ...(row.peerAdoptionAbove !== null ? { peerAdoptionAbove: row.peerAdoptionAbove } : {}),
    recommend: row.recommend,
    p: row.probability,
    reason: row.reason,
  };
}

/** The engine's rule back as a form input (the default set, written by the seed and tests). */
function fromEngineRule(rule: Rule): RuleInput {
  return {
    recommend: rule.recommend,
    has: [...(rule.has ?? [])],
    hasCategory: rule.hasCategory ?? null,
    sectors: [...(rule.sectors ?? [])],
    minSites: rule.minSites ?? null,
    peerAdoptionAbove: rule.peerAdoptionAbove ?? null,
    probability: rule.p,
    reason: rule.reason,
    enabled: true,
  };
}

/**
 * Field errors for every product, category or sector a rule names that the organisation does
 * not have. Empty when the rule is good to save.
 */
export function ruleReferenceErrors(rule: RuleInput, refs: RuleReferences): Record<string, string> {
  const errors: Record<string, string> = {};
  if (rule.recommend !== ANY_PEER_PRODUCT && !refs.productCodes.has(rule.recommend)) {
    errors.recommend = `${rule.recommend} is not in your catalogue.`;
  }
  const missing = rule.has.filter((code) => !refs.productCodes.has(code));
  if (missing.length) errors.has = `Not in your catalogue: ${missing.join(", ")}.`;
  if (rule.hasCategory && !refs.categories.has(rule.hasCategory)) {
    errors.hasCategory = `No product is in the category ${rule.hasCategory}.`;
  }
  const sectors = rule.sectors.filter((key) => !refs.sectorKeys.has(key));
  if (sectors.length) errors.sectors = `Not one of your sectors: ${sectors.join(", ")}.`;
  return errors;
}

/**
 * What is wrong with a stored rule now, in words, for Settings. Product codes never change and
 * products cannot be deleted, but a product's category can, and a rule may predate a catalogue
 * change; such a rule never fires (the engine skips what it cannot match) until it is fixed.
 */
export function ruleProblems(rule: RuleRow, refs: RuleReferences): string[] {
  const codes = [
    ...rule.has,
    ...(rule.recommend === ANY_PEER_PRODUCT ? [] : [rule.recommend]),
  ].filter((code) => !refs.productCodes.has(code));
  return [
    ...codes.map((code) => `${code} is no longer in your catalogue.`),
    ...(rule.hasCategory && !refs.categories.has(rule.hasCategory)
      ? [`No product is in the category ${rule.hasCategory} any more.`]
      : []),
    ...rule.sectors
      .filter((key) => !refs.sectorKeys.has(key))
      .map((key) => `The sector ${key} no longer exists.`),
  ];
}

/**
 * The spec's rules that fit an organisation: each one whose products it has (and, for rule 5,
 * a product in the Connectivity category), rule 3 with only the sectors it has, and rule 6 when
 * it has any product at all. The migration `20261203190000_recommendation_rules` applies the
 * same test in SQL to every organisation that existed; the seed and the tests use this.
 */
export function defaultRuleInputs(
  catalogue: readonly { code: string; category: string }[],
  sectorKeys: readonly string[],
): { number: number; input: RuleInput }[] {
  if (!catalogue.length) return [];
  const codes = new Set(catalogue.map((p) => p.code));
  const categories = new Set(catalogue.map((p) => p.category));
  const keys = new Set(sectorKeys);
  return RULES.flatMap((rule) => {
    const named = [
      ...(rule.has ?? []),
      ...(rule.recommend === ANY_PEER_PRODUCT ? [] : [rule.recommend]),
    ];
    if (!named.every((code) => codes.has(code))) return [];
    if (rule.hasCategory && !categories.has(rule.hasCategory)) return [];
    const input = fromEngineRule(rule);
    if (rule.sectors?.length) {
      input.sectors = rule.sectors.filter((key) => keys.has(key));
      if (!input.sectors.length) return [];
    }
    return [{ number: rule.id, input }];
  });
}

/** The number a new rule gets: one more than the highest, so a number is never reused. */
export function nextRuleNumber(numbers: readonly number[]): number {
  return numbers.reduce((max, n) => Math.max(max, n), 0) + 1;
}

const percent = (p: number) => `${Math.round(p * 100)}%`;

/** A rule's conditions in words: "Has Dedicated Fibre Internet · Banking or Government · 3+ sites". */
export function describeConditions(
  rule: RuleInput,
  names: { products: ReadonlyMap<string, string>; sectors: ReadonlyMap<string, string> },
): string {
  const product = (code: string) => names.products.get(code) ?? code;
  const parts = [
    ...(rule.has.length ? [`Has ${rule.has.map(product).join(" and ")}`] : []),
    ...(rule.hasCategory ? [`Has any ${rule.hasCategory} product`] : []),
    ...(rule.sectors.length
      ? [rule.sectors.map((key) => names.sectors.get(key) ?? key).join(" or ")]
      : []),
    ...(rule.minSites !== null ? [`${rule.minSites}+ sites`] : []),
    ...(rule.peerAdoptionAbove !== null
      ? [`More than ${percent(rule.peerAdoptionAbove)} of sector peers have it`]
      : []),
  ];
  return parts.join(" · ");
}

// ---------- Onboarding (drafted by Brutus) ----------

/** The lines of the onboarding prompt that ask for rules; `acceptDraftRules` holds Brutus to them. */
export function draftRulesPromptLines(): string[] {
  return [
    `Propose at most ${MAX_DRAFT_RULES} cross-sell rules for the products you propose: when a customer already has some of them (or one in a category) and lacks another, recommend that other one, with a base probability in percent (5 to 95) and a short reason (at most 120 characters). Name only codes and categories from your product list.`,
  ];
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const codeOf = (v: unknown) =>
  String(v ?? "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 12);

/**
 * The rules in a Brutus setup reply, checked against the products it drafted. A reply whose
 * rules are not a list of objects is refused (the caller then shows the template). A single
 * rule that names a product or category the draft does not have, or that breaks a rule an
 * admin's own entry must pass, is dropped. Drafts never carry sectors or peer rules: those are
 * added in Settings, where the organisation's real sector keys exist.
 */
export function acceptDraftRules(
  raw: unknown,
  products: readonly { code: string; category: string }[],
): { ok: true; rules: RuleInput[] } | { ok: false; reason: string } {
  if (raw === undefined || raw === null) return { ok: true, rules: [] };
  if (!Array.isArray(raw)) return { ok: false, reason: "bad rules" };
  const refs: RuleReferences = {
    productCodes: new Set(products.map((p) => p.code)),
    categories: new Set(products.map((p) => p.category)),
    sectorKeys: new Set(),
  };
  const rules: RuleInput[] = [];
  for (const row of raw) {
    if (!isRecord(row)) return { ok: false, reason: "bad rule" };
    if (rules.length === MAX_DRAFT_RULES) continue;
    const recommend = codeOf(row.recommend);
    if (!recommend) continue;
    const parsed = ruleInputSchema.safeParse({
      recommend,
      has: Array.isArray(row.has) ? row.has.map(codeOf) : [],
      hasCategory: typeof row.hasCategory === "string" ? row.hasCategory : null,
      sectors: [],
      minSites: typeof row.minSites === "number" ? row.minSites : null,
      peerAdoptionAbove: null,
      probability: typeof row.probability === "number" ? row.probability / 100 : Number.NaN,
      reason: typeof row.reason === "string" ? row.reason : "",
      enabled: true,
    });
    if (!parsed.success) continue;
    if (Object.keys(ruleReferenceErrors(parsed.data, refs)).length) continue;
    rules.push(parsed.data);
  }
  return { ok: true, rules };
}
