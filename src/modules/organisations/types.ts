// organisations module - sign-up, memberships, switching and onboarding (ADR-005).
//
// Types and zod schemas for this module. Enums come from Prisma.

import type { OrganisationStatus } from "@prisma/client";
import { Plan, Role } from "@prisma/client";

import { isTimeZone } from "@/lib/dates";
import { isCurrency } from "@/lib/money";
import type { OrganisationAccess } from "@/lib/organisation-access";
import { z } from "zod";

import type { InviteState } from "./service";

const text = (min: string, max: number) =>
  z.string({ error: min }).trim().min(1, min).max(max, `Keep it under ${max} characters.`);

const companySchema = text("Enter your company's name.", 80);

/**
 * Self-service sign-up: a person, the workspace they are setting BalloCRM up for (a company,
 * school, church... left blank it is named after them) and, optionally, a promo code that gives
 * the workspace full access with no trial.
 */
const signupFields = z.object({
  name: text("Enter your name.", 120),
  email: z
    .string({ error: "Enter a valid email, like name@example.com." })
    .trim()
    .toLowerCase()
    .pipe(z.email({ error: "Enter a valid email, like name@example.com." })),
  password: z
    .string({ error: "Use at least 10 characters." })
    .min(10, "Use at least 10 characters.")
    .max(200, "Keep it under 200 characters."),
  confirmPassword: z.string({ error: "Type your password again." }),
  company: z
    .string()
    .trim()
    .max(80, "Keep it under 80 characters.")
    .optional()
    .transform((v) => v || null),
  promoCode: z
    .string()
    .trim()
    .max(60)
    .optional()
    .transform((v) => v || null),
  // Enterprise is arranged with sales (or a promo code), never picked on the form.
  plan: z.enum([Plan.STARTER, Plan.GROWTH]).default(Plan.STARTER),
});

export const signupSchema = signupFields.refine((v) => v.password === v.confirmPassword, {
  path: ["confirmPassword"],
  message: "The passwords don't match.",
});

export type SignupInput = z.output<typeof signupSchema>;

/** A signed-in person adding another organisation of their own. */
export const newOrganisationSchema = z.object({
  company: companySchema,
  plan: z.enum([Plan.STARTER, Plan.GROWTH]).default(Plan.STARTER),
});

/** One organisation the signed-in person can open, for the switcher. */
export type OrganisationOption = {
  id: string;
  name: string;
  role: Role;
  current: boolean;
};

/** The organisation the session is in, as the shell shows it. */
export type CurrentOrganisation = {
  id: string;
  name: string;
  slug: string;
  plan: Plan;
  status: OrganisationStatus;
  /** Days of trial left; null when it is not on a trial. */
  trialDaysLeft: number | null;
  trialEndsAt: Date | null;
  /** The end of the last paid month (E12-10); null when nothing has been paid. */
  paidUntil: Date | null;
  /**
   * What it may do right now: READ_ONLY once the trial has ended unpaid (E12-11), or the paid
   * month has run out past its grace period (E12-10).
   */
  access: OrganisationAccess;
  onboarded: boolean;
};

// ---------- Invitations (E12-13) ----------

const blankToNull = (v: unknown) =>
  typeof v === "string" ? (v.trim() === "" ? null : v.trim()) : (v ?? null);

/** An admin invites an email to join with a role and, optionally, a team. */
export const inviteSchema = z.object({
  email: signupSchema.shape.email,
  role: z.enum(Role, { error: "Pick a role." }),
  // A team id, or a team name that is created when new (E18-02).
  teamId: z.preprocess(blankToNull, z.string().max(64, "Keep the team short.").nullable()),
});

/** What a new person sets when they accept: a name and a password. The email is the invite's. */
export const acceptInviteSchema = signupFields.pick({ name: true, password: true });

/** A pending invitation as the Users tab lists it. The token is never read back. */
export type InviteRow = {
  id: string;
  email: string;
  role: Role;
  teamId: string | null;
  /** The team's name, for showing (E18-02). */
  team: string | null;
  expiresAt: Date;
  createdAt: Date;
  /** Past its expiry: the link no longer works until it is sent again. */
  expired: boolean;
};

/** What the public accept page shows for a link. */
export type InviteView = {
  state: InviteState;
  organisationName: string;
  email: string;
  role: Role;
  /** The email already has a BalloCRM account: they sign in to accept and keep their password. */
  hasAccount: boolean;
};

// ---------- Currency and time zone (E12-16) ----------

/**
 * An admin sets the currency and time zone the organisation shows its data in.
 * `confirmCurrency`: the admin has read that amounts are not converted (needed only when the
 * currency changes and there is money already recorded).
 */
export const organisationLocaleSchema = z.object({
  currency: z
    .string({ error: "Pick a currency." })
    .trim()
    .toUpperCase()
    .refine(isCurrency, "Pick a currency from the list."),
  timeZone: z
    .string({ error: "Pick a time zone." })
    .trim()
    .refine(isTimeZone, "Pick a time zone from the list."),
  confirmCurrency: z.preprocess(
    (v) => v === true || v === "true" || v === "on",
    z.boolean().default(false),
  ),
});

export type OrganisationLocaleInput = z.output<typeof organisationLocaleSchema>;

/** One choice in a picker: the code or zone, and what the person reads. */
export type LocaleOption = { value: string; label: string };

/** Settings > Organisation: what is set now, and what an admin can change it to. */
export type OrganisationSettings = {
  name: string;
  currency: string;
  timeZone: string;
  /**
   * Deals, products, services or contracts already hold amounts. Changing the currency then
   * needs a confirmation, and a currency with other decimals (kwacha to yen) is refused.
   */
  hasMoney: boolean;
  currencies: LocaleOption[];
  timeZones: LocaleOption[];
};

/** Who joined through an invitation, for the action to open their session. */
export type AcceptedInvite = {
  organisationId: string;
  userId: string;
  email: string;
  /** True when the person was new and set a name and password. */
  created: boolean;
};
