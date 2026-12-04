// snapshots module - writes (E17-04): take a snapshot now (a manager) or once a week (the job).

import "server-only";

import { Stage } from "@prisma/client";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { tenantDb, type TenantClient } from "@/lib/tenant-db";
import { OPEN_STAGES } from "@/modules/pipeline/types";
import { canSetTargets } from "@/modules/targets/queries";
import { figuresFor, quarterPeriod } from "@/modules/targets/service";

import { weeklyDue } from "./service";

/**
 * Stores the forecast for the quarter `now` falls in (commit, best case, closed, weighted) and
 * every open deal's stage, amount, close date and grade, plus the deals closed in the quarter,
 * so the next snapshot can tell what was won or lost. Organisation-wide (no owner).
 */
export async function takeSnapshot(db: TenantClient, now: Date = new Date()) {
  const quarter = quarterPeriod(now.getUTCFullYear(), Math.floor(now.getUTCMonth() / 3));
  const deals = await db.opportunity.findMany({
    where: {
      OR: [
        { stage: { in: [...OPEN_STAGES] } },
        {
          stage: { in: [Stage.CLOSED_WON, Stage.CLOSED_LOST] },
          closeDate: { gte: quarter.start, lt: quarter.end },
        },
      ],
    },
    select: {
      id: true,
      ownerId: true,
      stage: true,
      grade: true,
      amount: true,
      weightedValue: true,
      closeDate: true,
    },
  });
  const f = figuresFor(deals, quarter);
  const weighted = deals
    .filter((d) => (OPEN_STAGES as readonly Stage[]).includes(d.stage))
    .reduce((n, d) => n + d.weightedValue, 0);
  return db.forecastSnapshot.create({
    data: {
      takenAt: now,
      periodStart: quarter.start,
      periodEnd: quarter.end,
      commit: BigInt(f.commit),
      bestCase: BigInt(f.best),
      closed: BigInt(f.closed),
      weighted: BigInt(weighted),
      deals: {
        create: deals.map((d) => ({
          opportunityId: d.id,
          stage: d.stage,
          amount: d.amount,
          closeDate: d.closeDate,
          grade: d.grade,
        })),
      },
    },
    select: { id: true, takenAt: true },
  });
}

/** The Take snapshot now button: MANAGER and ADMIN. Audited. */
export async function takeSnapshotNow(user: SessionUser, now: Date = new Date()) {
  if (!canSetTargets(user)) {
    throw new AppError("FORBIDDEN", "Only managers and admins take forecast snapshots.");
  }
  const db = tenantDb(user.organisationId);
  return withAudit(
    {
      actor: user,
      entity: "ForecastSnapshot",
      entityId: (s: { id: string }) => s.id,
      action: "CREATE",
      after: (s: unknown) => s,
    },
    () => takeSnapshot(db, now),
  );
}

/**
 * The weekly job, from the scheduler's tick: one snapshot a week per organisation. Running it
 * again in the same week (or after a manager took one that week) does nothing. Returns whether
 * it took one.
 */
export async function runWeeklySnapshot(
  organisationId: string,
  now: Date = new Date(),
): Promise<boolean> {
  const db = tenantDb(organisationId);
  const last = await db.forecastSnapshot.findFirst({
    orderBy: { takenAt: "desc" },
    select: { takenAt: true },
  });
  if (!weeklyDue(now, last?.takenAt ?? null)) return false;
  await takeSnapshot(db, now);
  return true;
}
