import "server-only";

import type { Plan } from "@prisma/client";

import { db } from "./db";
import { organisationAccess, writeRefusal, type OrganisationAccess } from "./organisation-access";

/**
 * Finding an organisation when there is no session to take it from (ADR-005): a webhook, a
 * public form or a link names it by its slug. These are platform lookups, so they use `db`;
 * everything after them uses `tenantDb` with the id they return.
 */

/** The id of the organisation with this slug, or null when there is none or it is suspended. */
export async function organisationIdForSlug(
  slug: string | null | undefined,
): Promise<string | null> {
  if (!slug) return null;
  const found = await db.organisation.findUnique({
    where: { slug: slug.trim().toLowerCase() },
    select: { id: true, status: true },
  });
  return found && found.status !== "SUSPENDED" ? found.id : null;
}

/**
 * What this organisation may do right now (`src/lib/organisation-access.ts` is the rule). One
 * that does not exist is treated as suspended: there is nothing to open or to write to.
 */
export async function organisationAccessFor(
  organisationId: string,
  now: Date = new Date(),
): Promise<OrganisationAccess> {
  const org = await db.organisation.findUnique({
    where: { id: organisationId },
    select: { status: true, plan: true, trialEndsAt: true, paidUntil: true },
  });
  return org ? organisationAccess(org, now) : "SUSPENDED";
}

/**
 * Throws FORBIDDEN when the organisation may not write: its trial has ended (E12-11) or it is
 * suspended (E12-14). The tenant client calls this before every write and `withAudit` before
 * every audited action, so no mutating path has to remember it.
 */
export async function assertOrganisationWritable(
  organisationId: string,
  now: Date = new Date(),
): Promise<void> {
  const refusal = writeRefusal(await organisationAccessFor(organisationId, now));
  if (refusal) throw refusal;
}

/**
 * Throws FORBIDDEN when the organisation is suspended or gone; read-only is fine. Billing asks
 * this instead of `assertOrganisationWritable` (E12-10): paying is how a read-only one gets out.
 */
export async function assertOrganisationOpen(
  organisationId: string,
  now: Date = new Date(),
): Promise<void> {
  const access = await organisationAccessFor(organisationId, now);
  if (access === "SUSPENDED") throw writeRefusal(access)!;
}

/**
 * For the few reads that tidy up as they go (scoring a deal on first view, building an empty
 * insights feed): true when the organisation may write, so they skip the write and show what is
 * stored instead of failing the read.
 */
export async function organisationCanWrite(
  organisationId: string,
  now: Date = new Date(),
): Promise<boolean> {
  return (await organisationAccessFor(organisationId, now)) === "FULL";
}

/**
 * Every organisation with full access, oldest first: what the platform's own jobs walk. A
 * suspended or read-only organisation is left as it is; its job runs again once it is usable.
 */
export async function writableOrganisationIds(now: Date = new Date()): Promise<string[]> {
  const rows = await db.organisation.findMany({
    where: { status: { not: "SUSPENDED" } },
    select: { id: true, status: true, plan: true, trialEndsAt: true, paidUntil: true },
    orderBy: { createdAt: "asc" },
  });
  return rows.filter((org) => organisationAccess(org, now) === "FULL").map((org) => org.id);
}

/** E13-46: the organisation's own retention periods for lead data (raw; privacy reads them). */
export async function leadRetentionOf(organisationId: string): Promise<unknown> {
  const row = await db.organisation.findUniqueOrThrow({
    where: { id: organisationId },
    select: { leadRetention: true },
  });
  return row.leadRetention;
}

/**
 * E13-46: stores the organisation's retention periods for lead data. The privacy module's
 * setRetention checks the role, validates the periods and audits the change.
 */
export async function storeLeadRetention(
  organisationId: string,
  periods: Record<string, number>,
): Promise<void> {
  await db.organisation.update({ where: { id: organisationId }, data: { leadRetention: periods } });
}

/** The organisation's plan, or null when there is no such organisation (a job's lookup). */
export async function organisationPlan(organisationId: string): Promise<Plan | null> {
  const org = await db.organisation.findUnique({
    where: { id: organisationId },
    select: { plan: true },
  });
  return org?.plan ?? null;
}
