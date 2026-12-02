// organisations module - sign-up, memberships, switching and onboarding (ADR-005).
//
// Pure business logic - no DB access, no I/O. Unit tests live next to this file.

import { createHash } from "node:crypto";

import type { Plan } from "@prisma/client";

import { seatLimit, TRIAL_DAYS } from "@/lib/plans";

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
