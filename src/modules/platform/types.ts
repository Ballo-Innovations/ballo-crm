// platform module - the platform admin console (E12-14).
//
// Types and zod schemas for this module. Enums come from Prisma.

import { Plan, type OrganisationStatus } from "@prisma/client";
import { z } from "zod";

import type { OrganisationAccess } from "@/lib/organisation-access";

import {
  normalisePromoCode,
  PROMO_CODE_PATTERN,
  TRIAL_EXTENSION_MAX_DAYS,
  type ConsoleAction,
} from "./service";

const DAYS_MESSAGE = `Enter a whole number of days, from 1 to ${TRIAL_EXTENSION_MAX_DAYS}.`;

/** One console command, as the screen and the API send it. */
export const consoleCommandSchema = z.discriminatedUnion(
  "action",
  [
    z.object({ action: z.literal("suspend") }),
    z.object({ action: z.literal("reactivate") }),
    z.object({ action: z.literal("activate") }),
    z.object({ action: z.literal("endTrial") }),
    z.object({
      action: z.literal("extendTrial"),
      days: z.coerce
        .number({ error: DAYS_MESSAGE })
        .int(DAYS_MESSAGE)
        .min(1, DAYS_MESSAGE)
        .max(TRIAL_EXTENSION_MAX_DAYS, DAYS_MESSAGE),
    }),
    z.object({
      action: z.literal("changePlan"),
      plan: z.enum(Plan, { error: "Choose a plan." }),
    }),
  ],
  { error: "That is not something the console can do." },
);

export const organisationIdSchema = z
  .string({ error: "That organisation isn't available." })
  .trim()
  .regex(/^[\w-]{1,40}$/, "That organisation isn't available.");

/** One organisation as the console lists it. Nothing here comes from inside the organisation. */
export type PlatformOrganisation = {
  id: string;
  name: string;
  slug: string;
  plan: Plan;
  status: OrganisationStatus;
  trialEndsAt: Date | null;
  /** The end of the last paid month (E12-10); null when nothing has been paid. */
  paidUntil: Date | null;
  /** Members who can sign in: what counts against the plan's seats. */
  activeMembers: number;
  createdAt: Date;
  /** What it may do right now (`src/lib/organisation-access.ts`). */
  access: OrganisationAccess;
  /** The commands that apply to it now. */
  actions: ConsoleAction[];
};

const CODE_MESSAGE = "Use 3 to 40 letters, digits or dashes.";

/** A new promo code, as the console form sends it. Empty optional fields mean "no limit". */
export const promoCodeSchema = z.object({
  code: z
    .string({ error: CODE_MESSAGE })
    .transform((v) => normalisePromoCode(v))
    .pipe(z.string().regex(PROMO_CODE_PATTERN, CODE_MESSAGE)),
  note: z
    .string()
    .trim()
    .max(120, "Keep the note under 120 characters.")
    .optional()
    .transform((v) => v || null),
  plan: z.enum(Plan, { error: "Choose a plan." }).default(Plan.ENTERPRISE),
  maxRedemptions: z
    .union([z.literal(""), z.coerce.number()])
    .optional()
    .transform((v) => (v === "" || v === undefined ? null : v))
    .pipe(
      z
        .number()
        .int("Enter a whole number of uses.")
        .min(1, "Allow at least one use.")
        .max(100_000, "That is too many uses.")
        .nullable(),
    ),
  expiresAt: z
    .union([z.literal(""), z.string()])
    .optional()
    .transform((v, ctx) => {
      if (!v) return null;
      const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v}T23:59:59.999+02:00` : v);
      if (Number.isNaN(date.getTime())) {
        ctx.addIssue({ code: "custom", message: "Enter a valid date." });
        return z.NEVER;
      }
      return date;
    }),
});

export type PromoCodeInput = z.output<typeof promoCodeSchema>;

export const promoCodeIdSchema = z
  .string({ error: "That code isn't available." })
  .trim()
  .regex(/^[\w-]{1,40}$/, "That code isn't available.");

/** One promo code as the console lists it. */
export type PromoCodeRow = {
  id: string;
  code: string;
  note: string | null;
  plan: Plan;
  maxRedemptions: number | null;
  redemptions: number;
  expiresAt: Date | null;
  active: boolean;
  /** Whether a sign-up could redeem it right now. */
  usable: boolean;
  createdAt: Date;
};
