// calibration module - the report's read (E16-07). Every read goes through tenantDb.

import "server-only";

import type { SessionUser } from "@/lib/auth";
import { assertRole, opportunityReadFilter } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";
import { LOST_STAGE, WON_STAGE } from "@/modules/pipeline/types";
import { committeeCoverage } from "@/modules/abm/service";
import { winRateRange } from "@/modules/competitors/service";

import { byBand, byFactor, byGrade, scoreAtClose, type ClosedDeal } from "./service";
import { CALIBRATION_ROLES, type CalibrationView } from "./types";

const CLOSED = [WON_STAGE, LOST_STAGE];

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
  // When each deal was closed: its latest move to the stage it is in now (E17-02). That time is
  // the one the closing rescore is stored at, so "before the close" leaves the rescore out.
  const moves = deals.length
    ? await db.stageChange.findMany({
        where: { opportunityId: { in: deals.map((d) => d.id) }, toStage: { in: [...CLOSED] } },
        select: { opportunityId: true, toStage: true, at: true },
      })
    : [];
  const stageOf = new Map(deals.map((d) => [d.id, d.stage]));
  const closedAt = new Map<string, Date>();
  for (const m of moves) {
    if (stageOf.get(m.opportunityId) !== m.toStage) continue;
    const prev = closedAt.get(m.opportunityId);
    if (!prev || m.at > prev) closedAt.set(m.opportunityId, m.at);
  }
  const scored: ClosedDeal[] = [];
  for (const d of deals) {
    const at = closedAt.get(d.id) ?? (d.stage === WON_STAGE ? d.wonAt : null);
    const point = scoreAtClose(d.scoreHistory, at);
    if (!point) continue;
    scored.push({
      won: d.stage === WON_STAGE,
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
