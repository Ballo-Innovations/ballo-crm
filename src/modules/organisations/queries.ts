// organisations module - sign-up, memberships, switching and onboarding (ADR-005).
//
// Read queries. Organisations and memberships are the platform's own tables, so these use `db`
// and always name the user or organisation they are for.

import "server-only";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { assertCan } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";
import { organisationAccess } from "@/lib/organisation-access";

import {
  currencyOptions,
  hashInviteToken,
  inviteState,
  timeZoneOptions,
  trialDaysLeft,
} from "./service";
import type {
  CurrentOrganisation,
  InviteRow,
  InviteView,
  OrganisationOption,
  OrganisationSettings,
} from "./types";

/** The organisations this person can open (active membership, not suspended), by name. */
export async function listMyOrganisations(user: SessionUser): Promise<OrganisationOption[]> {
  const memberships = await db.membership.findMany({
    where: { userId: user.id, active: true, organisation: { status: { not: "SUSPENDED" } } },
    select: { role: true, organisation: { select: { id: true, name: true } } },
    orderBy: { organisation: { name: "asc" } },
  });
  return memberships.map((m) => ({
    id: m.organisation.id,
    name: m.organisation.name,
    role: m.role,
    current: m.organisation.id === user.organisationId,
  }));
}

/** The organisation the session is in, or null when it no longer exists. */
/**
 * The session user as they are in another organisation they belong to, without moving the
 * session: the "New workspace" dialog sets up a new organisation while the app stays open on
 * the current one. Refused (NOT_FOUND) when they are not an active member or it is suspended.
 */
export async function memberIn(user: SessionUser, organisationId: string): Promise<SessionUser> {
  const m = await db.membership.findFirst({
    where: { userId: user.id, organisationId, active: true },
    select: { role: true, teamId: true, organisation: { select: { status: true } } },
  });
  if (!m || m.organisation.status === "SUSPENDED") {
    throw new AppError("NOT_FOUND", "That workspace isn't available.");
  }
  return { ...user, organisationId, role: m.role, teamId: m.teamId };
}

export async function getCurrentOrganisation(
  user: SessionUser,
  now: Date = new Date(),
): Promise<CurrentOrganisation | null> {
  const org = await db.organisation.findUnique({
    where: { id: user.organisationId },
    select: {
      id: true,
      name: true,
      slug: true,
      plan: true,
      status: true,
      trialEndsAt: true,
      paidUntil: true,
      onboardedAt: true,
    },
  });
  if (!org) return null;
  return {
    id: org.id,
    name: org.name,
    slug: org.slug,
    plan: org.plan,
    status: org.status,
    trialDaysLeft: org.status === "TRIALING" ? trialDaysLeft(org.trialEndsAt, now) : null,
    trialEndsAt: org.trialEndsAt,
    paidUntil: org.paidUntil,
    access: organisationAccess(org, now),
    onboarded: org.onboardedAt !== null,
  };
}

// ---------- Currency and time zone (E12-16) ----------

/**
 * Whether the organisation has money recorded: a deal, a product, a service or a contract. Then
 * a change of currency is shown with a warning and needs a confirmation.
 */
export async function hasMoneyRecorded(organisationId: string): Promise<boolean> {
  const db = tenantDb(organisationId);
  const counts = await Promise.all([
    db.opportunity.count({ take: 1 }),
    db.product.count({ take: 1 }),
    db.subscription.count({ take: 1 }),
    db.contract.count({ take: 1 }),
  ]);
  return counts.some((n) => n > 0);
}

/** Settings > Organisation (ADMIN only): the currency and time zone, and the choices. */
export async function getOrganisationSettings(user: SessionUser): Promise<OrganisationSettings> {
  assertCan(user, "admin.manage");
  const [org, hasMoney] = await Promise.all([
    db.organisation.findUniqueOrThrow({
      where: { id: user.organisationId },
      select: { name: true, currency: true, timeZone: true },
    }),
    hasMoneyRecorded(user.organisationId),
  ]);
  return {
    ...org,
    hasMoney,
    currencies: currencyOptions(),
    timeZones: timeZoneOptions(),
  };
}

/** Active members of the organisation: what counts against the plan's seats. */
export function countActiveMembers(organisationId: string): Promise<number> {
  return db.membership.count({ where: { organisationId, active: true } });
}

// ---------- Invitations (E12-13) ----------

/** What is read back of an invitation: never the token (only its hash is stored anyway). */
export const INVITE_FIELDS = {
  id: true,
  email: true,
  role: true,
  teamId: true,
  team: { select: { name: true } },
  expiresAt: true,
  createdAt: true,
} as const;

type InviteRecord = Omit<InviteRow, "expired" | "team"> & { team: { name: string } | null };

export function toInviteRow({ team, ...invite }: InviteRecord, now: Date): InviteRow {
  return {
    ...invite,
    team: team?.name ?? null,
    expired: inviteState({ ...invite, acceptedAt: null }, now) === "expired",
  };
}

/** The admin's organisation's invitations nobody has accepted yet, newest first. ADMIN only. */
export async function listInvites(user: SessionUser, now: Date = new Date()): Promise<InviteRow[]> {
  assertCan(user, "admin.manage");
  const rows = await tenantDb(user.organisationId).invite.findMany({
    where: { acceptedAt: null },
    select: INVITE_FIELDS,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
  return rows.map((row) => toInviteRow(row, now));
}

/**
 * What the public accept page shows for a link, or null when the link is not one of ours
 * (never sent, revoked, replaced by a newer one, or its organisation is suspended). The token
 * is the secret and names the organisation, so this is a platform lookup (ADR-005).
 */
export async function getInviteView(
  token: string,
  now: Date = new Date(),
): Promise<InviteView | null> {
  if (!token) return null;
  const invite = await db.invite.findUnique({
    where: { token: hashInviteToken(token) },
    select: {
      email: true,
      role: true,
      acceptedAt: true,
      expiresAt: true,
      organisation: { select: { name: true, status: true } },
    },
  });
  if (!invite || invite.organisation.status === "SUSPENDED") return null;
  const account = await db.user.findUnique({
    where: { email: invite.email },
    select: { id: true },
  });
  return {
    state: inviteState(invite, now),
    organisationName: invite.organisation.name,
    email: invite.email,
    role: invite.role,
    hasAccount: account !== null,
  };
}
