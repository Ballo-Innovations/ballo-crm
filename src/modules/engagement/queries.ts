// engagement module - Engagement events (DC tours, demos, events) and the unified timeline.
// Owner: Dev C | Epic: E3 (docs/04-delivery/03-tickets.csv)
//
// Read queries (Prisma). Apply row-level filters here: reps see own + team records.

import "server-only";

import type { Prisma } from "@prisma/client";

import { LOST_STAGE, OPEN_STAGE_FILTER, WON_STAGE } from "@/modules/pipeline/types";

import { getOrganisationLocale } from "@/lib/organisation";
import { tenantDb } from "@/lib/tenant-db";
import { accountReadFilter, opportunityReadFilter, type RbacUser } from "@/lib/rbac";

import {
  chartWindowStart,
  engagementConversion,
  engagementWeight,
  monthlyEngagement,
  pageCount,
} from "./service";
import {
  ENGAGEMENT_PAGE_SIZE,
  type AccountChoice,
  type EngagementListParams,
  type EngagementListResult,
  type EngagementMonth,
  CONVERSION_LOOKBACK_DAYS,
  CONVERSION_WINDOW_DAYS,
  type EngagementConversion,
} from "./types";

/** Every word must appear in the title, the account name or the contact's name. */
function searchFilter(q: string): Prisma.EngagementEventWhereInput[] {
  return q
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => {
      const contains = { contains: word, mode: "insensitive" as const };
      return {
        OR: [
          { title: contains },
          { account: { name: contains } },
          { contact: { OR: [{ firstName: contains }, { lastName: contains }] } },
        ],
      };
    });
}

function eventScope(user: RbacUser): Prisma.EngagementEventWhereInput {
  return { account: accountReadFilter(user) };
}

/** The log's filter: visible accounts, the picked types and the search words. */
function logWhere(user: RbacUser, params: EngagementListParams): Prisma.EngagementEventWhereInput {
  return {
    AND: [
      eventScope(user),
      ...(params.types.length ? [{ type: { in: params.types } }] : []),
      ...searchFilter(params.q),
    ],
  };
}

/**
 * Events per month for the last 12 months, split by type (E3-06). Uses the log's own filter, so
 * each month's total is the number of events the log lists for that month.
 */
export async function engagementByMonth(
  user: RbacUser,
  params: EngagementListParams,
  now: Date = new Date(),
): Promise<EngagementMonth[]> {
  const db = tenantDb(user.organisationId);
  // Months in the organisation's time zone (E12-16).
  const { timeZone } = await getOrganisationLocale(user.organisationId);
  const events = await db.engagementEvent.findMany({
    where: {
      AND: [
        logWhere(user, params),
        { occurredAt: { gte: chartWindowStart(now, undefined, timeZone), lte: now } },
      ],
    },
    select: { type: true, occurredAt: true },
  });
  return monthlyEngagement(events, now, undefined, timeZone);
}

/**
 * The /engagement event log (E3-01): events on accounts the user may see (reps: their team's),
 * newest first, filtered by type and search, a page at a time.
 */
export async function listEngagementEvents(
  user: RbacUser,
  params: EngagementListParams,
): Promise<EngagementListResult> {
  const db = tenantDb(user.organisationId);
  const scope = eventScope(user);
  const where = logWhere(user, params);
  const [total, grandTotal] = await Promise.all([
    db.engagementEvent.count({ where }),
    db.engagementEvent.count({ where: scope }),
  ]);
  const pages = pageCount(total);
  const page = Math.min(params.page, pages);
  const rows = await db.engagementEvent.findMany({
    where,
    orderBy: [{ occurredAt: "desc" }, { id: "desc" }],
    skip: (page - 1) * ENGAGEMENT_PAGE_SIZE,
    take: ENGAGEMENT_PAGE_SIZE,
    select: {
      id: true,
      type: true,
      title: true,
      body: true,
      productCode: true,
      occurredAt: true,
      createdById: true,
      account: { select: { id: true, name: true } },
      contact: { select: { firstName: true, lastName: true } },
      opportunity: { select: { name: true } },
    },
  });
  const authorIds = [...new Set(rows.map((r) => r.createdById).filter((id): id is string => !!id))];
  const authors = new Map(
    (
      await db.user.findMany({ where: { id: { in: authorIds } }, select: { id: true, name: true } })
    ).map((u) => [u.id, u.name]),
  );
  return {
    rows: rows.map((r) => ({
      id: r.id,
      type: r.type,
      title: r.title,
      body: r.body,
      productCode: r.productCode,
      occurredAt: r.occurredAt,
      accountId: r.account.id,
      accountName: r.account.name,
      contact: r.contact ? `${r.contact.firstName} ${r.contact.lastName}` : null,
      opportunity: r.opportunity?.name ?? null,
      createdBy: r.createdById ? (authors.get(r.createdById) ?? null) : null,
      points: engagementWeight(r.type),
    })),
    total,
    grandTotal,
    page,
    pageCount: pages,
  };
}

/** Accounts the user may log against, with their contacts and open deals, for the form. */
export async function listAccountChoices(user: RbacUser): Promise<AccountChoice[]> {
  const db = tenantDb(user.organisationId);
  const accounts = await db.account.findMany({
    where: accountReadFilter(user),
    orderBy: { name: "asc" },
    take: 1000,
    select: {
      id: true,
      name: true,
      contacts: {
        select: { id: true, firstName: true, lastName: true },
        orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
      },
      opportunities: {
        where: { stage: OPEN_STAGE_FILTER },
        select: { id: true, name: true },
        orderBy: { name: "asc" },
      },
    },
  });
  return accounts.map((a) => ({
    id: a.id,
    name: a.name,
    contacts: a.contacts.map((c) => ({ id: c.id, name: `${c.firstName} ${c.lastName}` })),
    opportunities: a.opportunities,
  }));
}

/**
 * Engagement and won deals: deals the user may see that closed (won or lost) in the last
 * `CONVERSION_WINDOW_DAYS`, against the engagement on their accounts in the lookback before
 * each close. The arithmetic is `engagementConversion`.
 */
export async function engagementConversionFor(
  user: RbacUser,
  now: Date = new Date(),
): Promise<EngagementConversion> {
  const db = tenantDb(user.organisationId);
  const day = 24 * 60 * 60 * 1000;
  const from = new Date(now.getTime() - CONVERSION_WINDOW_DAYS * day);
  const deals = await db.opportunity.findMany({
    where: {
      AND: [
        opportunityReadFilter(user),
        { stage: { in: [WON_STAGE, LOST_STAGE] }, closeDate: { gte: from, lte: now } },
      ],
    },
    select: { accountId: true, stage: true, closeDate: true },
  });
  if (!deals.length) return engagementConversion([], []);
  const accountIds = [...new Set(deals.map((d) => d.accountId))];
  const events = await db.engagementEvent.findMany({
    where: {
      accountId: { in: accountIds },
      occurredAt: { gte: new Date(from.getTime() - CONVERSION_LOOKBACK_DAYS * day), lte: now },
    },
    select: { accountId: true, type: true, occurredAt: true },
  });
  return engagementConversion(
    deals.map((d) => ({
      accountId: d.accountId,
      won: d.stage === WON_STAGE,
      closeDate: d.closeDate,
    })),
    events,
  );
}
