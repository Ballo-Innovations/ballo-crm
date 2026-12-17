// industry module - an organisation's own words and features (E20, ADR-007).
//
// Types and zod schemas for this module. Enums come from Prisma.

import { CommitteeRole, EngagementType, Lifecycle, Serves, Tier } from "@prisma/client";
import { z } from "zod";

import { goalUnitSchema, type GoalUnit } from "@/lib/goal-unit";

import { KIT_PARTS, type KitPart } from "./kits";

import { stageSettingsSchema } from "@/modules/pipeline/types";
import { proposedSectorsSchema } from "@/modules/sectors/types";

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
  "sector",
  "event",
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
  /** What the establishment is, in a few words ("Football club"): the pack's name unless set. */
  kind: string;
  nouns: Record<NounKey, Noun>;
  labels: LabelGroups;
};

/** What an organisation stores: only the words it changed from its pack. */
export type VocabularyOverrides = {
  kind?: string;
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
  /** What it does, in words any organisation understands (E20-16). */
  plain: string;
  description: string;
  /** App paths that belong to the feature: the path itself and everything under it. */
  paths: readonly string[];
};

export const FEATURES: Record<FeatureKey, FeatureInfo> = {
  keyAccounts: {
    name: "Key accounts (ABM)",
    plain: "Special plans for your most important relationships",
    description: "Tiered target lists, account plans and playbooks.",
    // The playbook (objection answers and discovery questions) is part of the sales kit, which
    // every organisation has: it no longer switches off with key accounts.
    paths: ["/abm", "/accounts/abm"],
  },
  buyingCommittee: {
    name: "Buying committee",
    plain: "Track who has a say in each decision, and where they stand",
    description: "Who decides on each deal, their influence and stance.",
    paths: [],
  },
  contracts: {
    name: "Contracts",
    plain: "Prepare, sign and renew written agreements",
    description: "Templates, e-signature and renewals.",
    paths: ["/contracts"],
  },
  quotes: {
    name: "Quotes",
    plain: "Send priced offers with discounts and approvals",
    description: "Priced quotes with discounts and approvals.",
    paths: ["/quotes"],
  },
  forecast: {
    name: "Forecast",
    plain: "Predict what you will achieve this month and quarter",
    description: "Weighted forecast, scenarios and targets.",
    paths: ["/forecast"],
  },
  competitors: {
    name: "Competitors",
    plain: "Keep notes on who you compete with",
    description: "Competitor profiles and head-to-head insights.",
    paths: ["/competitors"],
  },
  recommendations: {
    name: "Cross-sell recommendations",
    plain: "Suggestions of what to offer each relationship next",
    description: "What to offer each account next, and the whitespace matrix.",
    paths: [],
  },
};

const MAX_WORD = 40;

export const wordSchema = z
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
    kind: wordSchema.optional(),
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

export const servesSchema = z.enum(Serves, { error: "Pick who you mainly serve." });

/** Settings, Industry & wording: what an admin saves. */
export const industrySettingsSchema = z.object({
  serves: servesSchema.optional(),
  /** E21-02: what a deal counts; null for money, absent to keep it. */
  goalUnit: goalUnitSchema.nullable().optional(),
  pack: z.string({ error: "Pick an industry." }).trim().min(1, "Pick an industry."),
  vocabulary: vocabularyOverridesSchema.default({}),
  disabledFeatures: z
    .array(z.enum(FEATURE_KEYS, { error: "Pick features from the list." }))
    .default([])
    .refine((f) => new Set(f).size === f.length, "Send each feature once."),
});
export type IndustrySettingsInput = z.output<typeof industrySettingsSchema>;

/** An establishment's whole profile: the pack it starts from, its words and switched-off features. */
export const industryProfileSchema = z.object({
  serves: servesSchema.optional(),
  goalUnit: goalUnitSchema.nullable().optional(),
  pack: z.string({ error: "Pick an industry." }).trim().min(1, "Pick an industry.").max(40),
  vocabulary: vocabularyOverridesSchema.default({}),
  disabledFeatures: z
    .array(z.enum(FEATURE_KEYS, { error: "Pick features from the list." }))
    .default([])
    .refine((f) => new Set(f).size === f.length, "Send each feature once."),
});

/** Settings, Industry & wording: also set the pack's stages and sectors (once, on request). */
export const applyPackSchema = z.object({
  pack: z.string({ error: "Pick an industry." }).trim().min(1, "Pick an industry."),
  stages: z.boolean().default(false),
  sectors: z.boolean().default(false),
  /** E22-06: the parts of the pack's kit to add (record types, fields, pipelines and so on). */
  kit: z.array(z.enum(KIT_PARTS)).max(KIT_PARTS.length).default([]),
});

/** What applying one part of a kit did. */
export type KitPartResult = {
  added: number;
  /** Already there under the same name, so left as it is. */
  skipped: number;
  /** True when the plan's limit stopped the rest from being added. */
  limited: boolean;
};
export type KitResult = Partial<Record<KitPart, KitPartResult>>;

/** Settings, Set up with Brutus: the organisation in its own words. */
export const draftProfileSchema = z.object({
  description: z
    .string({ error: "Tell Brutus what your organisation does and for whom." })
    .trim()
    .min(20, "Add a little more: what you do and for whom.")
    .max(600, "Keep it under 600 characters."),
});

/** Settings, Set up with Brutus: the drafted stages and sectors to apply, each only if sent. */
export const applyDraftSchema = z.object({
  stages: stageSettingsSchema.optional(),
  sectors: proposedSectorsSchema.optional(),
});

/** One organisation's industry settings as stored, resolved for the app. */
export type IndustrySettings = {
  pack: string;
  /** E21-01: whether it mainly serves organisations, people or both. */
  serves: Serves;
  /** E21-02: what a deal counts, or null for money. */
  goalUnit: GoalUnit | null;
  /** What the organisation told us it does (onboarding), for Brutus to start from. */
  description: string;
  overrides: VocabularyOverrides;
  disabledFeatures: FeatureKey[];
};

/** What the app layout hands to client components. */
export type IndustryView = {
  pack: string;
  serves: Serves;
  vocabulary: Vocabulary;
  disabledFeatures: FeatureKey[];
  /** E22: the organisation's own record types, for the menu; absent means none. */
  recordTypes?: readonly { key: string; nameOne: string; nameMany: string }[];
};
