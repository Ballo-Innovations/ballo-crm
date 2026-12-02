// organisations module - sign-up, memberships, switching and onboarding (ADR-005).
//
// Pure business logic - no DB access, no I/O. Unit tests live next to this file.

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
