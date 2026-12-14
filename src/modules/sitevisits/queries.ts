// sitevisits module - reads (E17-06). Through tenantDb for the user's organisation (ADR-005).
// A known person's visits are read through the same row filters as the record itself, so a rep
// sees visits only for leads and accounts they may open. Anonymous visitors are counts only.

import "server-only";

import { db as platformDb } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { AppError } from "@/lib/errors";
import { accountReadFilter, type RbacUser } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";
import { leadReadFilter } from "@/modules/pipeline/queries";

import { sessionsOf, snippetFor, trackerScript } from "./service";
import type { PersonVisits, SiteTrackingView } from "./types";

const DAYS_30 = 30 * 86_400_000;

/** Settings, Website tracking. Admins. */
export async function getSiteTracking(
  user: RbacUser,
  now: Date = new Date(),
): Promise<SiteTrackingView> {
  if (user.role !== "ADMIN") throw new AppError("FORBIDDEN", "Website tracking is for admins.");
  const db = tenantDb(user.organisationId);
  const since = new Date(now.getTime() - DAYS_30);
  const [org, visitors, known, views] = await Promise.all([
    platformDb.organisation.findUniqueOrThrow({
      where: { id: user.organisationId },
      select: { siteKey: true, siteTracking: true, siteConsentBanner: true, siteHighIntent: true },
    }),
    db.webVisitor.count({ where: { lastSeenAt: { gte: since } } }),
    db.webVisitor.count({
      where: {
        lastSeenAt: { gte: since },
        OR: [{ leadId: { not: null } }, { contactId: { not: null } }],
      },
    }),
    db.webVisit.count({ where: { at: { gte: since } } }),
  ]);
  return {
    enabled: org.siteTracking,
    consentBanner: org.siteConsentBanner,
    highIntent: org.siteHighIntent,
    siteKey: org.siteKey,
    snippet: org.siteKey ? snippetFor(getEnv().NEXTAUTH_URL, org.siteKey) : null,
    appUrl: getEnv().NEXTAUTH_URL,
    counts: { visitors, anonymous: visitors - known, known, views },
  };
}

/** The script for a site key, or null when the key is not one we gave out. Public. */
export async function scriptForKey(siteKey: string): Promise<string | null> {
  if (!siteKey || siteKey.length > 64) return null;
  const org = await platformDb.organisation.findUnique({
    where: { siteKey },
    select: { siteTracking: true, siteConsentBanner: true },
  });
  if (!org) return null;
  // Switched off: an empty script, so the tag on the website does nothing and breaks nothing.
  if (!org.siteTracking) return "/* BalloCRM: website tracking is switched off. */";
  return trackerScript({
    baseUrl: getEnv().NEXTAUTH_URL,
    siteKey,
    consentBanner: org.siteConsentBanner,
  });
}

/** A lead's or a contact's visits, by session, for the timeline. Null when not theirs to see. */
export async function visitsFor(
  user: RbacUser,
  who: { leadId: string } | { contactId: string },
  now: Date = new Date(),
): Promise<PersonVisits | null> {
  const db = tenantDb(user.organisationId);
  const visible =
    "leadId" in who
      ? await db.lead.findFirst({
          where: { AND: [await leadReadFilter(user), { id: who.leadId }] },
          select: { id: true },
        })
      : await db.contact.findFirst({
          where: { id: who.contactId, account: accountReadFilter(user) },
          select: { id: true },
        });
  if (!visible) return null;
  const rows = await db.webVisit.findMany({
    where: { visitor: who },
    orderBy: { at: "desc" },
    take: 300,
    select: { page: true, title: true, at: true, highIntent: true },
  });
  const views = rows.map(({ page, ...rest }) => ({ path: page, ...rest }));
  const since = now.getTime() - DAYS_30;
  return {
    sessions: sessionsOf(views).slice(0, 20),
    recentViews: views.filter((v) => v.at.getTime() >= since).length,
    lastSeenAt: views[0]?.at ?? null,
  };
}

/** Every visit of the people on an account, by contact, for the account's page. */
export async function accountVisits(user: RbacUser, accountId: string, now: Date = new Date()) {
  const db = tenantDb(user.organisationId);
  const contacts = await db.contact.findMany({
    where: { accountId, account: accountReadFilter(user), webVisitors: { some: {} } },
    select: { id: true, firstName: true, lastName: true },
  });
  const out: { contactId: string; name: string; visits: PersonVisits }[] = [];
  for (const c of contacts) {
    const visits = await visitsFor(user, { contactId: c.id }, now);
    if (visits && visits.sessions.length) {
      out.push({ contactId: c.id, name: `${c.firstName} ${c.lastName}`.trim(), visits });
    }
  }
  return out;
}

/** Whether the organisation has website tracking switched on: panels hide when it is off. */
export async function trackingOn(organisationId: string): Promise<boolean> {
  const org = await platformDb.organisation.findUnique({
    where: { id: organisationId },
    select: { siteTracking: true },
  });
  return org?.siteTracking ?? false;
}

/** A person's page views as rows, for a data export. */
export async function exportVisits(
  organisationId: string,
  who: { leadId: string } | { contactId: string },
) {
  return tenantDb(organisationId).webVisit.findMany({
    where: { visitor: who },
    orderBy: { at: "asc" },
    select: { page: true, title: true, referrer: true, at: true },
  });
}
