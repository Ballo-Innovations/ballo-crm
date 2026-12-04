// organisations module - sign-up, memberships, switching and onboarding (ADR-005).
//
// Pure business logic - no DB access, no I/O. Unit tests live next to this file.

import { createHash } from "node:crypto";

import type { Plan } from "@prisma/client";

import { currencyName, minorUnitDigits } from "@/lib/money";
import { seatLimit, TRIAL_DAYS } from "@/lib/plans";

import type { LocaleOption } from "./types";

const DAY_MS = 86_400_000;
const SLUG_MAX = 40;

/** A short, link-safe name: lower case letters and digits joined by hyphens. */
export function slugify(name: string): string {
  const slug = name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, SLUG_MAX)
    .replace(/-+$/g, "");
  return slug || "org";
}

/** `base`, or `base-2`, `base-3`... : the first one nobody has taken. */
export function uniqueSlug(base: string, taken: ReadonlySet<string>): string {
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base}-${n}`)) n += 1;
  return `${base}-${n}`;
}

/** When a trial that starts now ends. */
export function trialEndsAt(now: Date): Date {
  return new Date(now.getTime() + TRIAL_DAYS * DAY_MS);
}

/** Whole days of trial left (a part day counts), 0 once over, null when there is no trial. */
export function trialDaysLeft(endsAt: Date | null, now: Date): number | null {
  if (!endsAt) return null;
  return Math.max(0, Math.ceil((endsAt.getTime() - now.getTime()) / DAY_MS));
}

/** How many more active members the plan allows; null = no limit. */
export function seatsLeft(plan: Plan, activeMembers: number): number | null {
  const limit = seatLimit(plan);
  return limit === null ? null : Math.max(0, limit - activeMembers);
}

// ---------- Invitations (E12-13) ----------

/** How long the link in an invitation email works. */
export const INVITE_DAYS = 7;

/** When an invitation sent now stops working. */
export function inviteExpiresAt(now: Date): Date {
  return new Date(now.getTime() + INVITE_DAYS * DAY_MS);
}

export type InviteState = "open" | "expired" | "used";

/** Where an invitation stands. Used wins over expired: the person did join. */
export function inviteState(
  invite: { acceptedAt: Date | null; expiresAt: Date },
  now: Date,
): InviteState {
  if (invite.acceptedAt) return "used";
  return invite.expiresAt.getTime() > now.getTime() ? "open" : "expired";
}

/**
 * What is stored for an invitation's token: its SHA-256. The token itself exists only in the
 * emailed link, so a copy of the Invite table cannot be used to join an organisation.
 */
export function hashInviteToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

// ---------- Currency and time zone (E12-16) ----------

/**
 * The currencies an organisation can pick: every ISO 4217 code Intl knows, by name, without the
 * withdrawn ones ("Zambian Kwacha (1968–2012)").
 */
export function currencyOptions(): LocaleOption[] {
  return Intl.supportedValuesOf("currency")
    .map((code) => ({ value: code, name: currencyName(code) }))
    .filter((c) => !/\(\d{4}/.test(c.name))
    .map((c) => ({ value: c.value, label: `${c.name} (${c.value})` }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

/** "GMT+2", "GMT-5", "GMT+5:30": the zone's offset at this instant. */
function offsetLabel(timeZone: string, now: Date): string {
  const name = new Intl.DateTimeFormat("en-GB", { timeZone, timeZoneName: "shortOffset" })
    .formatToParts(now)
    .find((p) => p.type === "timeZoneName")?.value;
  // ICU builds differ: some print "GMT" for zero, others "GMT+0". Always "GMT+0".
  return !name || name === "GMT" ? "GMT+0" : name;
}

/** Every IANA time zone Intl knows, and UTC: "Africa/Lusaka (GMT+2)", by name. */
export function timeZoneOptions(now: Date = new Date()): LocaleOption[] {
  const zones = new Set(["UTC", ...Intl.supportedValuesOf("timeZone")]);
  return [...zones]
    .sort((a, b) => a.localeCompare(b))
    .map((zone) => ({
      value: zone,
      label: `${zone.replace(/_/g, " ")} (${offsetLabel(zone, now)})`,
    }));
}

/**
 * Whether the currency may change (E12-16). Amounts are never converted: the stored minor
 * units are shown in the new currency as they are. So, once money is recorded:
 * - a currency with other decimals is refused (kwacha to yen would show every amount 100 times
 *   larger);
 * - any other change needs the admin to confirm they have read that.
 * Returns the message for the currency field, or null when the change is fine.
 */
export function currencyChangeRefusal(input: {
  from: string;
  to: string;
  hasMoney: boolean;
  confirmed: boolean;
}): string | null {
  if (input.from === input.to || !input.hasMoney) return null;
  if (minorUnitDigits(input.from) !== minorUnitDigits(input.to)) {
    return `Amounts are already recorded in ${input.from}, which has ${minorUnitDigits(input.from)} decimals; ${input.to} has ${minorUnitDigits(input.to)}, so every amount would change. Pick a currency with the same decimals.`;
  }
  if (!input.confirmed) {
    return "Amounts are not converted. Confirm that the amounts already recorded are shown in the new currency as they are.";
  }
  return null;
}

/** The invitation email, as plain text. */
export function inviteEmail(input: {
  organisationName: string;
  inviterName: string;
  roleLabel: string;
  link: string;
}): { subject: string; text: string } {
  return {
    subject: `Join ${input.organisationName} on BalloCRM`,
    text: [
      "Hello,",
      `${input.inviterName} has invited you to join ${input.organisationName} on BalloCRM as ${input.roleLabel}.`,
      `Open this link to accept: ${input.link}`,
      `The link works once and expires in ${INVITE_DAYS} days. If you were not expecting this, you can ignore this email.`,
    ].join("\n\n"),
  };
}
