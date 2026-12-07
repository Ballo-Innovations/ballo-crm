// platform module - the platform admin console (E12-14).
//
// Read queries. THIS MODULE IS THE ONE PLACE ALLOWED TO READ ACROSS ORGANISATIONS. It uses the
// platform client (`db`) on purpose, not `tenantDb`: the console is outside any organisation
// and lists them all. Two rules keep that safe:
//   1. every function here checks `platformAdmin` first, from the database, and answers
//      NOT_FOUND to anyone else, so the console does not exist as far as they can tell;
//   2. every query selects only the fields the console shows: the organisation's own row and a
//      count of its active members. Nothing from inside an organisation (accounts, deals,
//      contacts, people's names or emails) is read here. Keep it that way.

import "server-only";

import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { organisationAccess } from "@/lib/organisation-access";

import {
  availableActions,
  normalisePromoCode,
  PROMO_CODE_PATTERN,
  promoCodeUsable,
} from "./service";
import type { PlatformOrganisation, PromoCodeRow } from "./types";

/** Who is asking: only the id is trusted, the flag is always read from the database. */
export type PlatformActor = { id: string } | null | undefined;

/** True when this person is Ballo staff who run the platform. Never taken from the session. */
export async function isPlatformAdmin(userId: string | null | undefined): Promise<boolean> {
  if (!userId) return false;
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { platformAdmin: true },
  });
  return user?.platformAdmin === true;
}

/** Throws NOT_FOUND unless the actor is a platform admin: the console is a 404 for everyone else. */
export async function assertPlatformAdmin(actor: PlatformActor): Promise<void> {
  if (!(await isPlatformAdmin(actor?.id))) throw new AppError("NOT_FOUND", "Not found.");
}

/** BalloCRM's own organisation: the one its sales form writes to. */
export function platformOrganisationSlug(): string {
  return process.env.PLATFORM_ORG_SLUG || "ballo";
}

/** The fields the console shows and decides on. Used by the list and by each command. */
export const CONSOLE_FIELDS = {
  id: true,
  name: true,
  slug: true,
  plan: true,
  status: true,
  suspendedFrom: true,
  trialEndsAt: true,
  paidUntil: true,
  createdAt: true,
} as const;

/** Every organisation, newest first, with its plan, status, trial end and active members. */
export async function listOrganisations(
  actor: PlatformActor,
  now: Date = new Date(),
): Promise<PlatformOrganisation[]> {
  await assertPlatformAdmin(actor);
  const rows = await db.organisation.findMany({
    select: {
      ...CONSOLE_FIELDS,
      _count: { select: { memberships: { where: { active: true } } } },
    },
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
  });
  const ownSlug = platformOrganisationSlug();
  return rows.map(({ _count, suspendedFrom, ...org }) => ({
    ...org,
    activeMembers: _count.memberships,
    access: organisationAccess(org, now),
    actions: availableActions(
      { ...org, suspendedFrom, isPlatformOrganisation: org.slug === ownSlug },
      now,
    ),
  }));
}

// ---------- Promo codes ----------

const PROMO_FIELDS = {
  id: true,
  code: true,
  note: true,
  plan: true,
  maxRedemptions: true,
  redemptions: true,
  expiresAt: true,
  active: true,
  createdAt: true,
} as const;

/** Every promo code, newest first, for the console. Platform admins only. */
export async function listPromoCodes(
  actor: PlatformActor,
  now: Date = new Date(),
): Promise<PromoCodeRow[]> {
  await assertPlatformAdmin(actor);
  const rows = await db.promoCode.findMany({
    select: PROMO_FIELDS,
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
  });
  return rows.map((row) => ({ ...row, usable: promoCodeUsable(row, now) }));
}

/**
 * Whether a sign-up could redeem this code now (the Apply button). Public, so it answers only
 * yes with the normalised code, or no: never why, and nothing else about the code. Signing up
 * checks again and redeems atomically (`redeemPromoCode`).
 */
export async function checkPromoCode(
  raw: string,
  now: Date = new Date(),
): Promise<{ ok: true; code: string } | { ok: false }> {
  const code = normalisePromoCode(raw);
  if (!PROMO_CODE_PATTERN.test(code)) return { ok: false };
  const row = await db.promoCode.findUnique({
    where: { code },
    select: { active: true, expiresAt: true, maxRedemptions: true, redemptions: true },
  });
  return promoCodeUsable(row, now) ? { ok: true, code } : { ok: false };
}
