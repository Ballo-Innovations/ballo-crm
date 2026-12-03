// intelligence module, rules - each organisation's own cross-sell rules (E12-20).
//
// Types and zod schemas. A rule names the organisation's own product codes, product category
// and sector keys; the shape is checked here, and whether the organisation has what it names is
// the mutation's check (`ruleReferenceErrors`), so one organisation can never point a rule at
// another's catalogue.

import { z } from "zod";

import { sectorKeySchema } from "@/modules/sectors/types";

/** `recommend` value for "any product the account's sector peers have adopted" (rule 6). */
export const ANY_PEER_PRODUCT = "*";

/** Most rules one organisation keeps (switched-off ones included). */
export const MAX_RULES = 40;
/** Most rules onboarding drafts; the admin adds more in Settings. */
export const MAX_DRAFT_RULES = 8;
export const MAX_RULE_REASON = 120;
/** Base probabilities live inside the engine's clamp. */
export const RULE_PROBABILITY = { min: 0.05, max: 0.95 } as const;

const productCodeSchema = z
  .string({ error: "Pick a product from your catalogue." })
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9]{1,12}$/, "Pick a product from your catalogue.");

const PROBABILITY_MESSAGE = "Use a probability between 5% and 95%.";
const PEERS_MESSAGE = "Use a share between 1% and 99%.";

/**
 * A rule as an admin (or onboarding) sends it. Probabilities are fractions (0.40 for 40%).
 * Every rule ends with "and the account lacks the product", so a rule cannot also require it.
 */
export const ruleInputSchema = z
  .object({
    recommend: z.union([z.literal(ANY_PEER_PRODUCT), productCodeSchema], {
      error: "Pick the product to recommend.",
    }),
    has: z
      .array(productCodeSchema)
      .max(8, "Name at most 8 products.")
      .default([])
      .refine((codes) => new Set(codes).size === codes.length, "Name each product once."),
    hasCategory: z
      .string()
      .trim()
      .max(40, "Pick a category from your catalogue.")
      .nullish()
      .transform((v) => v || null),
    sectors: z
      .array(sectorKeySchema)
      .max(30, "Pick at most 30 sectors.")
      .default([])
      .refine((keys) => new Set(keys).size === keys.length, "Pick each sector once."),
    minSites: z.coerce
      .number({ error: "Enter a whole number of sites." })
      .int("Enter a whole number of sites.")
      .min(1, "Use at least 1 site.")
      .max(10_000, "That is too many sites.")
      .nullish()
      .transform((v) => v ?? null),
    peerAdoptionAbove: z.coerce
      .number({ error: PEERS_MESSAGE })
      .min(0.01, PEERS_MESSAGE)
      .max(0.99, PEERS_MESSAGE)
      .nullish()
      .transform((v) => v ?? null),
    probability: z.coerce
      .number({ error: PROBABILITY_MESSAGE })
      .min(RULE_PROBABILITY.min, PROBABILITY_MESSAGE)
      .max(RULE_PROBABILITY.max, PROBABILITY_MESSAGE),
    reason: z
      .string({ error: "Say why, in a few words." })
      .trim()
      .min(3, "Say why, in a few words.")
      .max(MAX_RULE_REASON, `Keep the reason under ${MAX_RULE_REASON} characters.`),
    enabled: z.boolean().default(true),
  })
  .superRefine((r, ctx) => {
    const issue = (path: string, message: string) =>
      ctx.addIssue({ code: "custom", message, path: [path] });
    if (r.recommend === ANY_PEER_PRODUCT) {
      if (r.peerAdoptionAbove === null) {
        issue("peerAdoptionAbove", "Say what share of sector peers must have the product.");
      }
    } else {
      if (r.peerAdoptionAbove !== null) {
        issue("peerAdoptionAbove", "Peer adoption only applies to “any product peers have”.");
      }
      if (r.has.includes(r.recommend)) {
        issue("has", "A rule cannot require the product it recommends.");
      }
      const conditions = r.has.length + (r.hasCategory ? 1 : 0) + r.sectors.length;
      if (!conditions && r.minSites === null) {
        issue("has", "Give the rule at least one condition: a product, category, sector or sites.");
      }
    }
  });

export type RuleInput = z.output<typeof ruleInputSchema>;

/** A stored rule, as Settings and the engine read it. */
export type RuleRow = RuleInput & {
  id: string;
  /** "Rule 3": the rule's number within the organisation, never reused. */
  number: number;
};

/** A stored rule with what is wrong with it now (a product or category it names is gone). */
export type RuleSetting = RuleRow & { problems: string[] };

/** What the rule form offers: the organisation's own catalogue, categories and sectors. */
export type RuleChoices = {
  products: { code: string; name: string; category: string }[];
  categories: string[];
  sectors: { key: string; name: string; archived: boolean }[];
};

/** What the organisation has, for checking that a rule names only real things. */
export type RuleReferences = {
  productCodes: ReadonlySet<string>;
  categories: ReadonlySet<string>;
  sectorKeys: ReadonlySet<string>;
};
