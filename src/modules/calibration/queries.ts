// calibration module - the report's read (E16-07). Every read goes through tenantDb.

import "server-only";

import type { SessionUser } from "@/lib/auth";
import { assertRole, opportunityReadFilter } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";
import { committeeCoverage } from "@/modules/abm/service";
import { winRateRange } from "@/modules/competitors/service";

import { byBand, byFactor, byGrade, scoreAtClose, type ClosedDeal } from "./service";
import { CALIBRATION_ROLES, type CalibrationView } from "./types";

const CLOSED = ["CLOSED_WON", "CLOSED_LOST"] as const;

/**
 * Closed deals with an expected close date in the range, each with the score it had when it
 * closed (from ScoreHistory, never recomputed). ADMIN and MANAGER.
 */
export async function getCalibration(
  user: SessionUser,
  raw: { from?: string; to?: string },
  now = new Date(),
): Promise<CalibrationView> {
  assertRole(user, CALIBRATION_ROLES);
  const db = tenantDb(user.organisationId);
  const range = winRateRange(raw, now);
  const deals = await db.opportunity.findMany({
    where: {
      AND: [
        opportunityReadFilter(user),
        { stage: { in: [...CLOSED] } },
        { closeDate: { gte: range.from, lte: range.to } },
      ],
    },
    select: {
      id: true,
      stage: true,
      wonAt: true,
      budgetConfirmed: true,
      competitorPresent: true,
      committee: { select: { role: true } },
      scoreHistory: { select: { score: true, grade: true, at: true } },
    },
  });
  // When each deal was closed: its latest move to the stage it is in now, from the audit log.
  const moves = deals.length
    ? await db.auditLog.findMany({
        where: {
          entity: "Opportunity",
          entityId: { in: deals.map((d) => d.id) },
          OR: CLOSED.map((stage) => ({ after: { path: ["stage"], equals: stage } })),
        },
        select: { entityId: true, at: true, after: true },
      })
    : [];
  const closedAt = new Map<string, Date>();
  for (const m of moves) {
    const deal = deals.find((d) => d.id === m.entityId);
    const stage = (m.after as { stage?: string } | null)?.stage;
    if (!deal || stage !== deal.stage) continue;
    const prev = closedAt.get(m.entityId);
    if (!prev || m.at > prev) closedAt.set(m.entityId, m.at);
  }
  const scored: ClosedDeal[] = [];
  for (const d of deals) {
    const at = closedAt.get(d.id) ?? (d.stage === "CLOSED_WON" ? d.wonAt : null);
    const point = scoreAtClose(d.scoreHistory, at);
    if (!point) continue;
    scored.push({
      won: d.stage === "CLOSED_WON",
      score: point.score,
      grade: point.grade,
      factors: {
        budget: d.budgetConfirmed,
        competitor: d.competitorPresent,
        committee: committeeCoverage(d.committee) >= 1,
      },
    });
  }
  return {
    fromIso: range.fromIso,
    toIso: range.toIso,
    closed: scored.length,
    unscored: deals.length - scored.length,
    grades: byGrade(scored),
    bands: byBand(scored),
    factors: byFactor(scored),
  };
}
