// forecast-scenarios module - the planner's read. Every read goes through tenantDb.

import "server-only";

import type { Grade } from "@prisma/client";

import type { SessionUser } from "@/lib/auth";
import { assertCan, can } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";
import { getCalibration } from "@/modules/calibration/queries";
import { GRADE_ORDER } from "@/modules/calibration/service";
import { CALIBRATION_ROLES } from "@/modules/calibration/types";
import { getStageConfig } from "@/modules/pipeline/queries";
import { isOpenStage, stageName } from "@/modules/pipeline/service";
import { WON_STAGE } from "@/modules/pipeline/types";
import { targetsFor } from "@/modules/targets/queries";
import { periodOptions } from "@/modules/targets/service";

import {
  MONTHS_SHOWN,
  baseRates,
  type BaseRate,
  type GradeHistory,
  type PlanDeal,
} from "./service";

export type ScenarioData = {
  quarter: { key: string; label: string; start: number; end: number };
  /** "company" for managers and the company-wide roles; a rep plans their own deals. */
  scope: "company" | "own";
  target: number | null;
  won: { at: number; amount: number }[];
  /** Open deals expected to close from the quarter start through the months the chart shows. */
  deals: PlanDeal[];
  base: Record<Grade, BaseRate>;
};

/**
 * Everything the scenario planner needs for the current quarter. A manager plans the whole
 * company against the sum of the reps' targets, with the historic win rate by grade from the
 * calibration report (last 12 months). A rep plans their own deals against their own target;
 * the calibration report is managers' only, so a rep starts from each grade's default rate.
 */
export async function getScenarioData(
  user: SessionUser,
  now: Date = new Date(),
): Promise<ScenarioData> {
  assertCan(user, "records.view");
  const db = tenantDb(user.organisationId);
  const quarter = periodOptions(now)[0]!;
  const everyone = can(user, "dashboards.executive");
  const windowEnd = new Date(
    Date.UTC(quarter.start.getUTCFullYear(), quarter.start.getUTCMonth() + MONTHS_SHOWN, 1),
  );

  const [targets, deals, config, calibration] = await Promise.all([
    targetsFor(db, quarter),
    db.opportunity.findMany({
      where: {
        closeDate: { gte: quarter.start, lt: windowEnd },
        ...(everyone ? {} : { ownerId: user.id }),
      },
      orderBy: [{ closeDate: "asc" }, { amount: "desc" }],
      select: {
        id: true,
        name: true,
        stage: true,
        grade: true,
        amount: true,
        closeDate: true,
        account: { select: { name: true } },
      },
    }),
    getStageConfig(db),
    CALIBRATION_ROLES.includes(user.role) ? getCalibration(user, {}, now) : Promise.resolve(null),
  ]);

  const target = everyone
    ? targets.size
      ? [...targets.values()].reduce((n, t) => n + t, 0)
      : null
    : (targets.get(user.id) ?? null);

  let history: GradeHistory | null = null;
  if (calibration) {
    history = {};
    GRADE_ORDER.forEach((g, i) => {
      const row = calibration.grades[i];
      if (row) history![g] = { won: row.won, closed: row.closed };
    });
  }

  return {
    quarter: {
      key: quarter.key,
      label: quarter.label,
      start: quarter.start.getTime(),
      end: quarter.end.getTime(),
    },
    scope: everyone ? "company" : "own",
    target,
    won: deals
      .filter((d) => d.stage === WON_STAGE)
      .map((d) => ({ at: d.closeDate.getTime(), amount: d.amount })),
    deals: deals
      .filter((d) => isOpenStage(d.stage))
      .map((d) => ({
        id: d.id,
        name: d.name,
        account: d.account.name,
        grade: d.grade,
        stage: stageName(config, d.stage),
        amount: d.amount,
        closeAt: d.closeDate.getTime(),
      })),
    base: baseRates(history),
  };
}
