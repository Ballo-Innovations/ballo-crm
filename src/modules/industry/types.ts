// industry module - an organisation's own words and features (E20, ADR-007).
//
// Types and zod schemas for this module. Enums come from Prisma.

import { CommitteeRole, EngagementType, Lifecycle, Tier } from "@prisma/client";
import { z } from "zod";

/** The record types an organisation may name in its own words. */
export const NOUN_KEYS = [
  "account",
  "contact",
  "lead",
  "deal",
  "pipeline",
  "product",
  "contract",
  "engagement",
] as const;
export type NounKey = (typeof NOUN_KEYS)[number];

/** A record type's name, singular and plural, in sentence case ("Account", "Accounts"). */
export type Noun = { one: string; many: string };

/** The fixed lists whose values an organisation may relabel (the stored values never change). */
export type LabelGroups = {
  engagementType: Record<EngagementType, string>;
  tier: Record<Tier, string>;
  lifecycle: Record<Lifecycle, string>;
  committeeRole: Record<CommitteeRole, string>;
};
export type LabelGroup = keyof LabelGroups;
export const LABEL_GROUPS = ["engagementType", "tier", "lifecycle", "committeeRole"] as const;

/** Everything the app needs to speak an organisation's language. */
export type Vocabulary = {
  nouns: Record<NounKey, Noun>;
  labels: LabelGroups;
};

/** What an organisation stores: only the words it changed from its pack. */
export type VocabularyOverrides = {
  nouns?: Partial<Record<NounKey, Partial<Noun>>>;
  labels?: { [G in LabelGroup]?: Partial<LabelGroups[G]> };
};

/**
 * Parts of the app an organisation can switch off when they do not fit its work. Switching one
 * off hides it from the menu, its pages answer "not found" and its panels are left out; the data
 * stays.
 */
export const FEATURE_KEYS = [
  "keyAccounts",
  "buyingCommittee",
  "contracts",
  "quotes",
  "forecast",
  "competitors",
  "recommendations",
] as const;
export type FeatureKey = (typeof FEATURE_KEYS)[number];

export type FeatureInfo = {
  name: string;
  description: string;
  /** App paths that belong to the feature: the path itself and everything under it. */
  paths: readonly string[];
};

export const FEATURES: Record<FeatureKey, FeatureInfo> = {
  keyAccounts: {
    name: "Key accounts (ABM)",
    description: "Tiered target lists, account plans and playbooks.",
    paths: ["/abm", "/accounts/abm", "/playbook"],
  },
  buyingCommittee: {
    name: "Buying committee",
    description: "Who decides on each deal, their influence and stance.",
    paths: [],
  },
  contracts: {
    name: "Contracts",
    description: "Templates, e-signature and renewals.",
    paths: ["/contracts"],
  },
  quotes: {
    name: "Quotes",
    description: "Priced quotes with discounts and approvals.",
    paths: ["/quotes"],
  },
  forecast: {
    name: "Forecast",
    description: "Weighted forecast, scenarios and targets.",
    paths: ["/forecast"],
  },
  competitors: {
    name: "Competitors",
    description: "Competitor profiles and head-to-head insights.",
    paths: ["/competitors"],
  },
  recommendations: {
    name: "Cross-sell recommendations",
    description: "What to offer each account next, and the whitespace matrix.",
    paths: [],
  },
};

const MAX_WORD = 40;

const wordSchema = z
  .string()
  .trim()
  .min(1, "Enter a word.")
  .max(MAX_WORD, `Keep it under ${MAX_WORD} characters.`)
  .regex(/^[\p{L}\p{N}][\p{L}\p{N} &'/-]*$/u, "Use letters, digits, spaces, & ' / or -.");

const nounSchema = z.object({ one: wordSchema, many: wordSchema }).partial();

const labelsSchema = <E extends Record<string, string>>(values: E) =>
  z
    .object(
      Object.fromEntries(Object.values(values).map((v) => [v, wordSchema.optional()])) as Record<
        E[keyof E],
        z.ZodOptional<typeof wordSchema>
      >,
    )
    .strict();

export const vocabularyOverridesSchema = z
  .object({
    nouns: z
      .object(
        Object.fromEntries(NOUN_KEYS.map((k) => [k, nounSchema.optional()])) as Record<
          NounKey,
          z.ZodOptional<typeof nounSchema>
        >,
      )
      .strict()
      .optional(),
    labels: z
      .object({
        engagementType: labelsSchema(EngagementType).optional(),
        tier: labelsSchema(Tier).optional(),
        lifecycle: labelsSchema(Lifecycle).optional(),
        committeeRole: labelsSchema(CommitteeRole).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

/** Settings, Industry & wording: what an admin saves. */
export const industrySettingsSchema = z.object({
  pack: z.string({ error: "Pick an industry." }).trim().min(1, "Pick an industry."),
  vocabulary: vocabularyOverridesSchema.default({}),
  disabledFeatures: z
    .array(z.enum(FEATURE_KEYS, { error: "Pick features from the list." }))
    .default([])
    .refine((f) => new Set(f).size === f.length, "Send each feature once."),
});
export type IndustrySettingsInput = z.output<typeof industrySettingsSchema>;

/** Settings, Industry & wording: also set the pack's stages and sectors (once, on request). */
export const applyPackSchema = z.object({
  pack: z.string({ error: "Pick an industry." }).trim().min(1, "Pick an industry."),
  stages: z.boolean().default(false),
  sectors: z.boolean().default(false),
});

/** One organisation's industry settings as stored, resolved for the app. */
export type IndustrySettings = {
  pack: string;
  overrides: VocabularyOverrides;
  disabledFeatures: FeatureKey[];
};

/** What the app layout hands to client components. */
export type IndustryView = {
  pack: string;
  vocabulary: Vocabulary;
  disabledFeatures: FeatureKey[];
};
