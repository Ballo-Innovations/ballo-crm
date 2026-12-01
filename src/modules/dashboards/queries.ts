// dashboards module - VSI, forecast, charts.
// Owner: Dev B | Epic: E6 (docs/04-delivery/03-tickets.csv)
//
// Read queries (Prisma). The executive dashboard is company-wide: the roles allowed to see it
// (permission matrix, "Dashboards: executive") see every account.

import "server-only";

import { db } from "@/lib/db";
import { assertCan, type RbacUser } from "@/lib/rbac";

import { buildVsi, executiveKpis, forecastByMonth } from "./service";
import type { ExecutiveDashboard, VsiRow } from "./types";

/**
 * The executive dashboard's KPI strip and monthly forecast (E6-01). Two queries: the ARR sum
 * and every deal's forecast fields. Throws FORBIDDEN for a role without "dashboards.executive".
 */
export async function getExecutiveDashboard(
  user: RbacUser & { role: RbacUser["role"] },
  now: Date = new Date(),
): Promise<ExecutiveDashboard> {
  assertCan(user, "dashboards.executive");
  const [arr, deals] = await Promise.all([
    db.subscription.aggregate({ where: { active: true }, _sum: { annualValue: true } }),
    db.opportunity.findMany({
      select: {
        id: true,
        stage: true,
        grade: true,
        amount: true,
        weightedValue: true,
        closeDate: true,
        createdAt: true,
        wonAt: true,
      },
    }),
  ]);
  return {
    kpis: executiveKpis({ arr: arr._sum.annualValue ?? 0, deals }, now),
    forecast: forecastByMonth(deals, now),
  };
}

/**
 * The Vertical Sales Index (E6-02): every sector ranked by ARR with growth, weighted pipeline,
 * rank movement against last quarter and penetration. Two queries. Company-wide, so it needs
 * "dashboards.executive" (API spec: /vsi is for managers and above).
 */
export async function getVsi(user: RbacUser, now: Date = new Date()): Promise<VsiRow[]> {
  assertCan(user, "dashboards.executive");
  const [accounts, deals] = await Promise.all([
    db.account.findMany({
      select: {
        id: true,
        sector: true,
        subscriptions: {
          select: { annualValue: true, startDate: true, endDate: true, active: true },
        },
      },
    }),
    db.opportunity.findMany({
      select: { stage: true, weightedValue: true, account: { select: { sector: true } } },
    }),
  ]);
  return buildVsi(
    {
      accounts,
      deals: deals.map((d) => ({
        sector: d.account.sector,
        stage: d.stage,
        weightedValue: d.weightedValue,
      })),
    },
    now,
  );
}
