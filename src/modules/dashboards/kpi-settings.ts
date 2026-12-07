// dashboards module - the organisation's dashboard figures (E21-03): read and save. Admins
// pick and order them in Settings; the dashboard reads them.

import "server-only";

import { z } from "zod";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import {
  getOrganisationLocale,
  organisationIndustryRow,
  storeDashboardKpis,
} from "@/lib/organisation";
import { assertCan } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";
import { parseInput } from "@/lib/validation";
import { OPEN_STAGE_FILTER } from "@/modules/pipeline/types";

import {
  attendance,
  conversionRate,
  engagementThisWeek,
  KPI_KEYS,
  MAX_KPIS,
  newLeadsCount,
  openPipeline,
  overdueFollowUps,
  resolveKpis,
  revenue12Months,
  wonThisMonth,
  type KpiKey,
} from "./kpis";

const DAY = 24 * 60 * 60 * 1000;

/** The figures this organisation's dashboard shows, in order. */
export async function dashboardKpisFor(organisationId: string): Promise<KpiKey[]> {
  const row = await organisationIndustryRow(organisationId);
  return resolveKpis(row.dashboardKpis, row.industryPack, row.disabledFeatures);
}

export const kpiListSchema = z
  .array(z.enum(KPI_KEYS, { error: "Pick figures from the list." }))
  .min(1, "Keep at least one figure.")
  .max(MAX_KPIS, `Pick up to ${MAX_KPIS} figures.`)
  .refine((keys) => new Set(keys).size === keys.length, "Pick each figure once.");

/** Saves the dashboard's figures, in order. ADMIN. Audited. */
export async function saveDashboardKpis(user: SessionUser, raw: unknown): Promise<KpiKey[]> {
  assertCan(user, "admin.manage");
  const keys = parseInput(z.object({ kpis: kpiListSchema }), raw).kpis;
  const before = (await organisationIndustryRow(user.organisationId)).dashboardKpis;
  await withAudit(
    {
      actor: user,
      entity: "Organisation",
      entityId: user.organisationId,
      action: "UPDATE",
      before: { dashboardKpis: before },
      after: { dashboardKpis: keys },
    },
    () => storeDashboardKpis(user.organisationId, keys),
  );
  return keys;
}

export type KpiFigures = {
  newLeads?: number;
  conversion?: number | null;
  wonThisMonth?: { count: number; value: number };
  openPipeline?: { count: number; value: number };
  engagementWeek?: number;
  attendance?: { checkIns: number; events: number; perEvent: number | null };
  overdueFollowUps?: number;
  revenue?: number;
};

/**
 * The new figures (E21-03) for the ones the dashboard shows, organisation-wide like the rest of
 * the executive dashboard. Loads only the rows those figures need.
 */
export async function getKpiFigures(
  user: SessionUser,
  keys: readonly KpiKey[],
  now: Date = new Date(),
): Promise<KpiFigures> {
  assertCan(user, "dashboards.executive");
  const db = tenantDb(user.organisationId);
  const want = new Set(keys);
  const year = new Date(now.getTime() - 366 * DAY);
  const out: KpiFigures = {};
  const leadsNeeded = want.has("newLeads") || want.has("conversion");
  const wonNeeded = want.has("wonThisMonth") || want.has("revenue");
  const [leads, won, open, events, held, overdue, locale] = await Promise.all([
    leadsNeeded
      ? db.lead.findMany({
          where: { createdAt: { gte: new Date(now.getTime() - 90 * DAY) } },
          select: { createdAt: true, status: true },
        })
      : [],
    wonNeeded
      ? db.opportunity.findMany({
          where: { wonAt: { gte: year } },
          select: { wonAt: true, amount: true },
        })
      : [],
    want.has("openPipeline")
      ? db.opportunity.findMany({
          where: { stage: OPEN_STAGE_FILTER },
          select: { stage: true, amount: true },
        })
      : [],
    want.has("engagementWeek")
      ? db.engagementEvent.findMany({
          where: { occurredAt: { gte: new Date(now.getTime() - 7 * DAY), lte: now } },
          select: { occurredAt: true },
        })
      : [],
    want.has("attendance")
      ? db.event.findMany({
          where: { startsAt: { gte: new Date(now.getTime() - 30 * DAY), lte: now } },
          select: {
            startsAt: true,
            _count: { select: { attendances: { where: { status: "ATTENDED" } } } },
          },
        })
      : [],
    want.has("overdueFollowUps")
      ? db.task.findMany({
          where: { doneAt: null, dueAt: { lt: now } },
          select: { dueAt: true, doneAt: true },
        })
      : [],
    getOrganisationLocale(user.organisationId),
  ]);
  if (want.has("newLeads")) out.newLeads = newLeadsCount(leads, now);
  if (want.has("conversion")) out.conversion = conversionRate(leads, now);
  if (want.has("wonThisMonth")) out.wonThisMonth = wonThisMonth(won, now, locale.timeZone);
  if (want.has("revenue")) out.revenue = revenue12Months(won, now);
  if (want.has("openPipeline")) out.openPipeline = openPipeline(open);
  if (want.has("engagementWeek")) out.engagementWeek = engagementThisWeek(events, now);
  if (want.has("attendance")) {
    out.attendance = attendance(
      held.map((e) => ({ startsAt: e.startsAt, attended: e._count.attendances })),
      now,
    );
  }
  if (want.has("overdueFollowUps")) out.overdueFollowUps = overdueFollowUps(overdue, now);
  return out;
}
