// snapshots module - reads (E17-04): the What changed view and forecast accuracy.

import "server-only";

import { WON_STAGE } from "@/modules/pipeline/types";

import type { SessionUser } from "@/lib/auth";
import { assertCan } from "@/lib/rbac";
import { tenantDb, type TenantClient } from "@/lib/tenant-db";
import { canSetTargets } from "@/modules/targets/queries";
import { quarterPeriod } from "@/modules/targets/service";

import { START_WINDOW_DAYS, diffSnapshots, forecastAccuracy, snapshotLabel } from "./service";
import type { Accuracy, SnapDeal, SnapshotsView } from "./types";

/** How many snapshots the pickers offer, newest first. */
export const SNAPSHOTS_SHOWN = 26;

async function snapDeals(db: TenantClient, snapshotId: string): Promise<SnapDeal[]> {
  const rows = await db.forecastSnapshotDeal.findMany({
    where: { snapshotId },
    select: { opportunityId: true, stage: true, amount: true, closeDate: true, grade: true },
  });
  const names = new Map(
    (
      await db.opportunity.findMany({
        where: { id: { in: rows.map((r) => r.opportunityId) } },
        select: { id: true, name: true },
      })
    ).map((o) => [o.id, o.name]),
  );
  return rows.map((r) => ({ ...r, name: names.get(r.opportunityId) ?? "A deleted deal" }));
}

/**
 * Forecast accuracy for the quarter before `now`: what closed (won) in it over the commit
 * forecast in the first snapshot taken in its first 14 days. No such snapshot, no figure.
 */
export async function lastQuarterAccuracy(db: TenantClient, now: Date): Promise<Accuracy> {
  const q = Math.floor(now.getUTCMonth() / 3);
  const period = quarterPeriod(now.getUTCFullYear(), q - 1);
  const windowEnd = new Date(period.start.getTime() + START_WINDOW_DAYS * 86_400_000);
  const first = await db.forecastSnapshot.findFirst({
    where: { periodStart: period.start, takenAt: { gte: period.start, lt: windowEnd } },
    orderBy: { takenAt: "asc" },
    select: { commit: true, takenAt: true },
  });
  if (!first) return { status: "NO_SNAPSHOT", periodLabel: period.label };
  const won = await db.opportunity.aggregate({
    where: { stage: WON_STAGE, closeDate: { gte: period.start, lt: period.end } },
    _sum: { amount: true },
  });
  const closed = won._sum.amount ?? 0;
  const commit = Number(first.commit);
  return {
    status: "OK",
    periodLabel: period.label,
    commit,
    closed,
    accuracy: forecastAccuracy(closed, commit),
    takenAt: first.takenAt,
  };
}

/**
 * The Forecast page's What changed: the snapshots to pick from, the diff between two (by default
 * the latest two), and last quarter's accuracy. Company-wide, so for the executive roles.
 */
export async function getSnapshots(
  user: SessionUser,
  params: { from?: string | null; to?: string | null },
  now: Date = new Date(),
): Promise<SnapshotsView> {
  assertCan(user, "dashboards.executive");
  const db = tenantDb(user.organisationId);
  const list = await db.forecastSnapshot.findMany({
    orderBy: { takenAt: "desc" },
    take: SNAPSHOTS_SHOWN,
    select: { id: true, takenAt: true, periodStart: true, periodEnd: true },
  });
  const snapshots = list.map((s) => ({
    id: s.id,
    takenAt: s.takenAt,
    label: snapshotLabel(s.takenAt),
  }));
  const pick = (id: string | null | undefined) => list.find((s) => s.id === id);
  const to = pick(params.to) ?? list[0];
  const from = pick(params.from) ?? list.find((s) => to && s.takenAt < to.takenAt);
  const accuracy = await lastQuarterAccuracy(db, now);
  const base = { snapshots, accuracy, canTake: canSetTargets(user) };
  if (!to || !from || from.id === to.id) {
    return {
      ...base,
      periodLabel: quarterPeriod(now.getUTCFullYear(), Math.floor(now.getUTCMonth() / 3)).label,
      fromId: from?.id ?? null,
      toId: to?.id ?? null,
      diff: null,
    };
  }
  // The newer snapshot's quarter is the one compared.
  const period = { start: to.periodStart, end: to.periodEnd };
  const [a, b] = await Promise.all([snapDeals(db, from.id), snapDeals(db, to.id)]);
  return {
    ...base,
    periodLabel: quarterPeriod(
      to.periodStart.getUTCFullYear(),
      Math.floor(to.periodStart.getUTCMonth() / 3),
    ).label,
    fromId: from.id,
    toId: to.id,
    diff: diffSnapshots(a, b, period),
  };
}
