// leadgen module - public intake links (E13-19 referral, E13-20 events): the pure rules. A link is
// an IntakeLink row; its token is shown once and only its sha256 is stored, so the token is the
// secret and, being unique across the platform, also names the one organisation it belongs to.

import { createHash, randomBytes } from "node:crypto";

import type { IntakeLinkKind } from "@prisma/client";
import { z } from "zod";

import { normalizePhone } from "@/modules/accounts/phone";
import type { IntakeItem } from "@/modules/pipeline/intake/types";

/** Every link token starts with this, so a pasted one is recognisable in support. */
export const LINK_TOKEN_PREFIX = "bl_";

/** A new random token: 32 bytes, url-safe. Shown once to the manager, never stored. */
export function newLinkToken(random: (n: number) => Buffer = randomBytes): string {
  return `${LINK_TOKEN_PREFIX}${random(32).toString("base64url")}`;
}

/** What is stored: the sha256 of the token, hex. */
export function hashLinkToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** Only strings shaped like one of our tokens are looked up at all. */
export function looksLikeLinkToken(token: string): boolean {
  return /^bl_[\w-]{40,60}$/.test(token);
}

/** The public address of a link. */
export const linkPath = (token: string) => `/link/${token}`;

export type LinkState = "OPEN" | "OFF" | "EXPIRED";

/** A link takes submissions while it is on and before its expiry (exclusive). */
export function linkState(link: { active: boolean; expiresAt: Date | null }, now: Date): LinkState {
  if (!link.active) return "OFF";
  if (link.expiresAt && link.expiresAt.getTime() <= now.getTime()) return "EXPIRED";
  return "OPEN";
}

/** The source and channel each link kind feeds (lead engine spec section 3). */
export const LINK_SOURCE: Record<
  IntakeLinkKind,
  { sourceKey: string; channel: "REFERRAL" | "EVENT" }
> = {
  PARTNER: { sourceKey: "referral", channel: "REFERRAL" },
  EVENT: { sourceKey: "events", channel: "EVENT" },
  WEBINAR: { sourceKey: "events", channel: "EVENT" },
};

const blankToUndefined = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);

/** "2026-12-31" from a date field, or nothing. */
const optionalDay = z.preprocess(
  blankToUndefined,
  z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a date.")
    .optional(),
);

/** A manager's new link. A label holds no comma: it is the partner filter's value on /leads. */
export const createLinkSchema = z.object({
  kind: z.enum(["PARTNER", "EVENT", "WEBINAR"]),
  label: z
    .string({ error: "Enter a name." })
    .trim()
    .min(1, "Enter a name.")
    .max(120, "Keep it under 120 characters.")
    .refine((v) => !v.includes(","), "Leave commas out of the name."),
  ownerId: z.preprocess(blankToUndefined, z.string().min(1).max(64).optional()),
  expiresOn: optionalDay,
});
export type CreateLinkInput = z.input<typeof createLinkSchema>;

/** The end of the expiry day (UTC): a link set to expire on the 31st works all that day. */
export function expiryFromDay(day: string | undefined): Date | null {
  if (!day) return null;
  const at = new Date(`${day}T23:59:59.999Z`);
  return Number.isNaN(at.getTime()) ? null : at;
}

export const setLinkActiveSchema = z.object({ id: z.string().min(1).max(64), active: z.boolean() });

const phoneField = z.preprocess(
  blankToUndefined,
  z
    .string()
    .optional()
    .refine((v) => v === undefined || normalizePhone(v) !== null, "Enter a valid phone number."),
);
const emailField = z.preprocess(
  blankToUndefined,
  z.string().trim().email("Enter a valid email address.").max(320).optional(),
);

/**
 * The partner's referral form. `website` is the honeypot, as on the enquiry form. An email or a
 * phone is needed: without one nobody can follow the referral up.
 */
export const referralSchema = z
  .object({
    company: z
      .string({ error: "Enter the company." })
      .trim()
      .min(1, "Enter the company.")
      .max(120, "Keep it under 120 characters."),
    contactName: z
      .string({ error: "Enter the contact's name." })
      .trim()
      .min(1, "Enter the contact's name.")
      .max(120, "Keep it under 120 characters."),
    email: emailField,
    phone: phoneField,
    note: z.preprocess(
      blankToUndefined,
      z.string().trim().max(1500, "Keep the note under 1,500 characters.").optional(),
    ),
    website: z.string().optional(),
  })
  .refine((v) => v.website || v.email !== undefined || v.phone !== undefined, {
    path: ["email"],
    message: "Enter an email or a phone number.",
  });
export type ReferralInput = z.output<typeof referralSchema>;

/** A referral as an intake item: a REFERRAL lead with the partner (the link's label) as campaign. */
export function referralItem(form: ReferralInput, link: { id: string; label: string }): IntakeItem {
  return {
    channel: "REFERRAL",
    sourceKey: LINK_SOURCE.PARTNER.sourceKey,
    campaign: link.label,
    company: form.company,
    contactName: form.contactName,
    email: form.email ?? null,
    phone: form.phone ?? null,
    message: form.note ? `Referred by ${link.label}: ${form.note}` : `Referred by ${link.label}.`,
    raw: {
      linkId: link.id,
      company: form.company,
      contactName: form.contactName,
      email: form.email ?? null,
      phone: form.phone ?? null,
      note: form.note ?? null,
    },
  };
}

export type PartnerCounts = { referrals: number; conversions: number };

/**
 * Referrals and conversions per partner label, from the leads' (campaign, status) pairs; `count`
 * is how many leads share the pair (a grouped read), one when left out.
 */
export function partnerCounts(
  leads: readonly { campaign: string | null; status: string; count?: number }[],
): Map<string, PartnerCounts> {
  const out = new Map<string, PartnerCounts>();
  for (const l of leads) {
    if (!l.campaign) continue;
    const n = l.count ?? 1;
    const c = out.get(l.campaign) ?? { referrals: 0, conversions: 0 };
    c.referrals += n;
    if (l.status === "CONVERTED") c.conversions += n;
    out.set(l.campaign, c);
  }
  return out;
}
