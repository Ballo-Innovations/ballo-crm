// targets module - reads (E17-03).

import "server-only";

import { Role } from "@prisma/client";

import type { SessionUser } from "@/lib/auth";
import { assertCan, can } from "@/lib/rbac";
import { tenantDb, type TenantClient } from "@/lib/tenant-db";

import {
  figuresFor,
  periodOptions,
  pickPeriod,
  totalOf,
  withTarget,
  type TargetDeal,
} from "./service";
import type { Period, TargetsView } from "./types";

/** MANAGER and ADMIN set targets (E17-03). */
export function canSetTargets(user: Pick<SessionUser, "role">): boolean {
  return user.role === Role.ADMIN || user.role === Role.MANAGER;
}

/** Each rep's target for exactly this period (the latest when there are several). */
export async function targetsFor(db: TenantClient, period: Period): Promise<Map<string, number>> {
  const rows = await db.target.findMany({
    where: { periodStart: period.start, periodEnd: period.end, userId: { not: null } },
    orderBy: { updatedAt: "asc" },
    select: { userId: true, amount: true },
  });
  return new Map(rows.map((r) => [r.userId!, Number(r.amount)]));
}

/**
 * The Forecast page's targets: per rep and in total, target, closed, commit, best case, gap,
 * coverage and status for one period. Managers and the company-wide roles see every seller; a
 * rep sees their own row only.
 */
export async function getTargets(
  user: SessionUser,
  periodKey: string | null | undefined,
  now: Date = new Date(),
): Promise<TargetsView> {
  assertCan(user, "records.view");
  const db = tenantDb(user.organisationId);
  const period = pickPeriod(periodKey, now);
  const everyone = can(user, "dashboards.executive");

  const [targets, deals, members] = await Promise.all([
    targetsFor(db, period),
    db.opportunity.findMany({
      where: {
        closeDate: { gte: period.start, lt: period.end },
        ...(everyone ? {} : { ownerId: user.id }),
      },
      select: {
        ownerId: true,
        stage: true,
        grade: true,
        amount: true,
        weightedValue: true,
        closeDate: true,
      },
    }),
    db.membership.findMany({
      where: { active: true, ...(everyone ? {} : { userId: user.id }) },
      select: { userId: true, role: true, user: { select: { name: true } } },
    }),
  ]);

  const byOwner = new Map<string, TargetDeal[]>();
  for (const d of deals) byOwner.set(d.ownerId, [...(byOwner.get(d.ownerId) ?? []), d]);
  // Sellers are reps and managers, plus anyone else who owns deals or has a target.
  const people = members.filter(
    (m) =>
      m.role === Role.REP ||
      m.role === Role.MANAGER ||
      byOwner.has(m.userId) ||
      targets.has(m.userId) ||
      m.userId === user.id,
  );
  const rows = people
    .map((m) => ({
      userId: m.userId,
      name: m.user.name,
      ...withTarget(figuresFor(byOwner.get(m.userId) ?? [], period), targets.get(m.userId) ?? null),
    }))
    .sort((a, b) => b.closed - a.closed || a.name.localeCompare(b.name));
  // A period from a link that is not among the usual six is still offered, so the picker shows it.
  const periods = periodOptions(now);
  if (!periods.some((p) => p.key === period.key)) periods.unshift(period);
  return {
    period,
    periods,
    rows,
    total: totalOf(rows),
    canSet: canSetTargets(user),
  };
}
