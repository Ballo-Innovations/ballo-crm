// organisations module - sign-up, memberships, switching and onboarding (ADR-005).
//
// Read queries. Organisations and memberships are the platform's own tables, so these use `db`
// and always name the user or organisation they are for.

import "server-only";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";

import { trialDaysLeft } from "./service";
import type { CurrentOrganisation, OrganisationOption } from "./types";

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
    onboarded: org.onboardedAt !== null,
  };
}

/** Active members of the organisation: what counts against the plan's seats. */
export function countActiveMembers(organisationId: string): Promise<number> {
  return db.membership.count({ where: { organisationId, active: true } });
}
