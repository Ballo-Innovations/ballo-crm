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
import { getIndustryView } from "@/modules/industry/queries";
import { getStageConfig } from "@/modules/pipeline/queries";
import { isOpenStage } from "@/modules/pipeline/service";
import { OPEN_STAGE_FILTER } from "@/modules/pipeline/types";
import { paymentTotals } from "@/modules/payments/service";
import { listSectorOptions } from "@/modules/sectors/queries";

import {
  attendance,
  conversionRate,
  engagementThisWeek,
  isDashboardKey,
  MAX_KPIS,
  newLeadsCount,
  openPipeline,
  overdueFollowUps,
  ownFigureLabel,
  parseOwnFigure,
  resolveDashboardKeys,
  revenue12Months,
  wonThisMonth,
  type DashboardKey,
  type KpiKey,
  type OwnFigureType,
} from "./kpis";

const DAY = 24 * 60 * 60 * 1000;

/** The figures this organisation's dashboard shows, in order: catalogue keys and its own. */
export async function dashboardKpisFor(organisationId: string): Promise<DashboardKey[]> {
  const row = await organisationIndustryRow(organisationId);
  return resolveDashboardKeys(row.dashboardKpis, row.industryPack, row.disabledFeatures);
}

export const kpiListSchema = z
  .array(z.string().refine(isDashboardKey, "Pick figures from the list."))
  .min(1, "Keep at least one figure.")
  .max(MAX_KPIS, `Pick up to ${MAX_KPIS} figures.`)
  .refine((keys) => new Set(keys).size === keys.length, "Pick each figure once.");

/** Saves the dashboard's figures, in order. ADMIN. Audited. */
export async function saveDashboardKpis(user: SessionUser, raw: unknown): Promise<DashboardKey[]> {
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

/** A figure built from the organisation's own setup, ready to show. */
export type OwnFigureCard = {
  key: DashboardKey;
  type: OwnFigureType;
  /** The stage, group or offering it counts. */
  name: string;
  label: string;
  value: number;
  href: string;
};

/**
 * Every figure this organisation could show from its own setup: one per open stage, group and
 * offering, labelled in its words. No counts: this is the list Settings picks from.
 */
export async function ownFigureOptions(
  organisationId: string,
): Promise<{ key: DashboardKey; type: OwnFigureType; name: string; label: string }[]> {
  const db = tenantDb(organisationId);
  const [stages, sectors, products, view] = await Promise.all([
    getStageConfig(db),
    listSectorOptions(db),
    db.product.findMany({ select: { code: true, name: true }, orderBy: { name: "asc" }, take: 50 }),
    getIndustryView(organisationId),
  ]);
  const words = {
    dealMany: view.vocabulary.nouns.deal.many,
    accountMany: view.vocabulary.nouns.account.many,
  };
  const option = (type: OwnFigureType, ref: string, name: string) => ({
    key: `${type}:${ref}`,
    type,
    name,
    label: ownFigureLabel(type, name, words),
  });
  return [
    ...stages.filter((s) => isOpenStage(s.stage)).map((s) => option("stage", s.stage, s.name)),
    ...sectors.map((s) => option("sector", s.key, s.name)),
    ...products.map((p) => option("product", p.code, p.name)),
  ];
}

/**
 * The own figures among `keys`, counted now. One whose stage, group or offering no longer
 * exists is left out, so the dashboard never shows a figure about nothing.
 */
export async function getOwnFigures(
  user: SessionUser,
  keys: readonly DashboardKey[],
): Promise<OwnFigureCard[]> {
  assertCan(user, "dashboards.executive");
  const wanted = keys.filter((k) => parseOwnFigure(k) !== null);
  if (!wanted.length) return [];
  const db = tenantDb(user.organisationId);
  const options = new Map((await ownFigureOptions(user.organisationId)).map((o) => [o.key, o]));
  const cards: OwnFigureCard[] = [];
  for (const key of wanted) {
    const option = options.get(key);
    const figure = parseOwnFigure(key);
    if (!option || !figure) continue;
    const value =
      figure.type === "stage"
        ? await db.opportunity.count({ where: { stage: figure.ref } })
        : figure.type === "sector"
          ? await db.account.count({ where: { sector: figure.ref } })
          : await db.opportunity.count({
              where: { stage: OPEN_STAGE_FILTER, productCodes: { has: figure.ref } },
            });
    cards.push({ ...option, value, href: figure.type === "sector" ? "/accounts" : "/pipeline" });
  }
  return cards;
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
  /** Customer payments marked paid this month and last (E21-15), in minor units. */
  collected?: { thisMonth: number; lastMonth: number };
};

/**
 * The new figures (E21-03) for the ones the dashboard shows, organisation-wide like the rest of
 * the executive dashboard. Loads only the rows those figures need.
 */
export async function getKpiFigures(
  user: SessionUser,
  keys: readonly DashboardKey[],
  now: Date = new Date(),
): Promise<KpiFigures> {
  assertCan(user, "dashboards.executive");
  const db = tenantDb(user.organisationId);
  const want = new Set(keys as readonly string[]) as Set<KpiKey>;
  const year = new Date(now.getTime() - 366 * DAY);
  const out: KpiFigures = {};
  const leadsNeeded = want.has("newLeads") || want.has("conversion");
  const wonNeeded = want.has("wonThisMonth") || want.has("revenue");
  const [leads, won, open, events, held, overdue, locale, paid] = await Promise.all([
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
    want.has("collected")
      ? db.customerPayment.findMany({
          where: {
            status: "PAID",
            paidAt: { gte: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)) },
          },
          select: { status: true, amount: true, paidAt: true },
        })
      : [],
  ]);
  if (want.has("collected")) {
    const t = paymentTotals({ payments: paid, pledges: [] }, now);
    out.collected = { thisMonth: t.collectedThisMonth, lastMonth: t.collectedLastMonth };
  }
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
