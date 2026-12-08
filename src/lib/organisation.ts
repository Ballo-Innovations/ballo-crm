import "server-only";

import type { Plan } from "@prisma/client";

import { cache } from "react";

import { isTimeZone } from "./dates";
import { db } from "./db";
import { DEFAULT_LOCALE, formatFor, type Formatter, type OrganisationLocale } from "./format";
import { goalUnitOf, type GoalUnit } from "./goal-unit";
import { isCurrency } from "./money";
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

/**
 * E12-16: the currency and time zone the organisation shows its data in. Read once per request
 * (React `cache`) and passed to the formatters; an organisation that is gone gets the defaults,
 * and a stored value Intl no longer knows falls back to its default rather than breaking a page.
 */
export const getOrganisationLocale = cache(
  async (organisationId: string): Promise<OrganisationLocale> => {
    const row = await db.organisation.findUnique({
      where: { id: organisationId },
      select: { currency: true, timeZone: true, goalUnitOne: true, goalUnitMany: true },
    });
    return {
      currency: isCurrency(row?.currency) ? row.currency : DEFAULT_LOCALE.currency,
      timeZone: isTimeZone(row?.timeZone) ? row.timeZone : DEFAULT_LOCALE.timeZone,
      ...(row && goalUnitOf(row) ? { unit: goalUnitOf(row) } : {}),
    };
  },
);

/** The organisation's formatter (`formatFor`), for server components and server-built text. */
export async function formatterFor(organisationId: string): Promise<Formatter> {
  return formatFor(await getOrganisationLocale(organisationId));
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

/** E20-02: the organisation's industry pack, word changes and switched-off features, raw. */
export const organisationIndustryRow = cache(async (organisationId: string) => {
  const row = await db.organisation.findUnique({
    where: { id: organisationId },
    select: {
      name: true,
      industry: true,
      industryPack: true,
      vocabulary: true,
      disabledFeatures: true,
      serves: true,
      goalUnitOne: true,
      goalUnitMany: true,
      dashboardKpis: true,
    },
  });
  return (
    row ?? {
      name: "",
      industry: null,
      industryPack: "b2b",
      vocabulary: null,
      disabledFeatures: [] as string[],
      serves: "ORGANISATIONS" as const,
      goalUnitOne: null,
      goalUnitMany: null,
      dashboardKpis: [] as string[],
    }
  );
});

/**
 * E20-07: stores the organisation's industry settings. The industry module's mutation checks the
 * role, validates the settings and audits the change.
 */
export async function storeIndustrySettings(
  organisationId: string,
  data: {
    industryPack: string;
    vocabulary: object;
    disabledFeatures: string[];
    serves?: "ORGANISATIONS" | "PEOPLE" | "BOTH";
    /** E21-02: null stores money; absent keeps what is there. */
    goalUnit?: GoalUnit | null;
  },
): Promise<void> {
  const { goalUnit, ...rest } = data;
  await db.organisation.update({
    where: { id: organisationId },
    data: {
      ...rest,
      ...(goalUnit !== undefined
        ? { goalUnitOne: goalUnit?.one ?? null, goalUnitMany: goalUnit?.many ?? null }
        : {}),
    },
  });
}

/**
 * E21-03: stores the executive dashboard's figures, in order. The dashboards module checks the
 * role, cleans the list and audits the change.
 */
export async function storeDashboardKpis(organisationId: string, keys: string[]): Promise<void> {
  await db.organisation.update({ where: { id: organisationId }, data: { dashboardKpis: keys } });
}

/**
 * E21-13: the event a self check-in link names. The token is the secret and unique across the
 * platform, so it names the organisation; a suspended organisation's links stop working.
 */
export async function eventForCheckInToken(token: string): Promise<{
  id: string;
  organisationId: string;
  organisationName: string;
  title: string;
  kind: string;
  startsAt: Date;
  endsAt: Date | null;
  place: string | null;
} | null> {
  if (!/^[\w-]{20,100}$/.test(token)) return null;
  const e = await db.event.findUnique({
    where: { checkInToken: token },
    select: {
      id: true,
      organisationId: true,
      title: true,
      kind: true,
      startsAt: true,
      endsAt: true,
      place: true,
      organisation: { select: { name: true, status: true } },
    },
  });
  if (!e || e.organisation.status === "SUSPENDED") return null;
  const { organisation, ...rest } = e;
  return { ...rest, organisationName: organisation.name };
}

/**
 * E13-19, E13-20: the public intake link (referral, event or webinar) a token's hash names. The
 * hash is unique across the platform, so it names exactly one organisation; a suspended
 * organisation's links stop working. The caller hashes the token and checks the link's state.
 */
export async function intakeLinkForTokenHash(tokenHash: string): Promise<{
  id: string;
  organisationId: string;
  organisationName: string;
  access: OrganisationAccess;
  kind: "PARTNER" | "EVENT" | "WEBINAR";
  label: string;
  active: boolean;
  expiresAt: Date | null;
} | null> {
  if (!/^[0-9a-f]{64}$/.test(tokenHash)) return null;
  const link = await db.intakeLink.findUnique({
    where: { tokenHash },
    select: {
      id: true,
      organisationId: true,
      kind: true,
      label: true,
      active: true,
      expiresAt: true,
      organisation: {
        select: { name: true, status: true, plan: true, trialEndsAt: true, paidUntil: true },
      },
    },
  });
  if (!link) return null;
  const access = organisationAccess(link.organisation, new Date());
  if (access === "SUSPENDED") return null;
  const { organisation, ...rest } = link;
  return { ...rest, organisationName: organisation.name, access };
}
