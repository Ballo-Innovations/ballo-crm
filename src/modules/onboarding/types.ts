// onboarding module - a new organisation's first-run setup (ADR-005).
//
// Types and zod schemas for this module. Enums come from Prisma.

import { z } from "zod";

import { defInputSchema } from "@/modules/customfields/types";
import { KPI_KEYS, MAX_KPIS } from "@/modules/dashboards/kpis";

import {
  LEAD_PROFILE_ORIGINS,
  leadProfileSchema,
  type LeadProfileDraft,
} from "@/modules/lead-profile/types";
import { isTimeZone } from "@/lib/dates";
import { isCurrency } from "@/lib/money";

import { MAX_DRAFT_RULES, ruleInputSchema } from "@/modules/intelligence/rules/types";
import { stageSettingsSchema } from "@/modules/pipeline/types";
import { proposedSectorsSchema } from "@/modules/sectors/types";
import { industryProfileSchema } from "@/modules/industry/types";

/** Most products the wizard sets up; the rest are added from the catalogue later. */
export const MAX_SETUP_PRODUCTS = 12;
/** Most sectors Brutus proposes; an admin can add more in Settings. */
export const MAX_SETUP_SECTORS = 12;
/** E21-04: custom fields Brutus may propose at setup. */
export const MAX_SETUP_FIELDS = 8;

/** Step 1: what the company sells and to whom, in its own words. Brutus works from this. */
export const businessProfileSchema = z.object({
  industry: z
    .string({ error: "Tell us what you sell and who you sell it to." })
    .trim()
    .min(20, "Add a little more: what you sell and who you sell it to.")
    .max(600, "Keep it under 600 characters."),
  /** E12-16: the currency and time zone it shows its data in; left out, they stay as they are. */
  currency: z
    .string()
    .trim()
    .toUpperCase()
    .refine(isCurrency, "Pick a currency from the list.")
    .optional(),
  timeZone: z.string().trim().refine(isTimeZone, "Pick a time zone from the list.").optional(),
  /** E20-08: the industry pack the admin confirmed; left out, it is suggested from `industry`. */
  pack: z.string().trim().max(40).optional(),
});

export type BusinessProfile = {
  company: string;
  industry: string;
  /** The currency product prices are proposed in (E12-16); kwacha when left out. */
  currency?: string;
  /** E20-08: the industry pack; B2B when left out. */
  pack?: string;
};

export const setupProductSchema = z.object({
  code: z
    .string({ error: "Give the product a short code." })
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]{1,12}$/, "Use up to 12 letters and digits."),
  name: z
    .string({ error: "Name the product." })
    .trim()
    .min(1, "Name the product.")
    .max(80, "Keep the name under 80 characters."),
  category: z
    .string({ error: "Give it a category." })
    .trim()
    .min(1, "Give it a category.")
    .max(40, "Keep the category under 40 characters."),
  /** Annual list price in whole ngwee. */
  listPrice: z.coerce
    .number({ error: "Enter a price." })
    .int("Enter a price.")
    .min(0, "A price cannot be negative.")
    .max(1_000_000_000_000, "That price is too large."),
});

export type SetupProduct = z.output<typeof setupProductSchema>;

/**
 * What the wizard saves: the organisation's stage settings, its sectors (E12-15), its starter
 * catalogue and the recommendation rules the admin kept (E12-20). Sectors left out keep the
 * organisation's list as it is; rules left out add none.
 */
export const setupSchema = z.object({
  stages: stageSettingsSchema,
  sectors: proposedSectorsSchema.optional(),
  /** E20-12: how the app talks to this establishment, as Brutus drafted it or the admin changed it. */
  profile: industryProfileSchema.optional(),
  rules: z
    .array(ruleInputSchema)
    .max(MAX_DRAFT_RULES, `Keep up to ${MAX_DRAFT_RULES} rules here; add more in Settings.`)
    .optional(),
  /** E21-03: the dashboard's figures, as Brutus proposed them; left out, the pack's default. */
  kpis: z.array(z.enum(KPI_KEYS)).max(MAX_KPIS).optional(),
  /**
   * The dashboard's figures in order, where some are built from this setup's own parts, named
   * by name: "stage:<stage name>", "group:<group name>", "offer:<product code>", or a
   * catalogue key. Wins over `kpis`; resolved to stored keys when the setup is saved.
   */
  figures: z.array(z.string().trim().min(1).max(100)).max(MAX_KPIS).optional(),
  /** E21-04: custom fields to create, as Brutus drafted them and the admin kept them. */
  customFields: z
    .array(defInputSchema)
    .max(MAX_SETUP_FIELDS, `Keep up to ${MAX_SETUP_FIELDS} fields here; add more in Settings.`)
    .optional(),
  products: z
    .array(setupProductSchema)
    .max(MAX_SETUP_PRODUCTS, `Add up to ${MAX_SETUP_PRODUCTS} products here; the rest can follow.`)
    .refine(
      (products) => new Set(products.map((p) => p.code)).size === products.length,
      "Give each product a different code.",
    ),
});

export type Setup = z.output<typeof setupSchema>;

/** A drafted setup and where it came from, for the "Suggested by Brutus" label. */
export type SetupDraft = { setup: Setup; source: "ai" | "template" };

/**
 * What finishing onboarding saves (E13-45): the setup, and the lead profile the admin confirmed
 * on the last step, held to the same schema as Settings, Lead profile. `origin` says whether the
 * admin kept Brutus's draft as it was (BRUTUS), the template (TEMPLATE) or changed it (MANUAL).
 */
export const onboardingSchema = setupSchema.extend({
  /** E20-08: the industry pack to keep, with its words and switched-off features. */
  pack: z.string().trim().max(40).optional(),
  leadProfile: z
    .object({
      profile: leadProfileSchema,
      origin: z.enum(LEAD_PROFILE_ORIGINS, { error: "Pick where the profile came from." }),
    })
    .optional(),
});

export type OnboardingInput = z.output<typeof onboardingSchema>;

/** Step 1's result: the drafted setup and the drafted lead profile. */
export type OnboardingDraft = SetupDraft & {
  leadProfile: LeadProfileDraft;
  /** E20-08: the pack the setup was drafted for. */
  pack: string;
};
