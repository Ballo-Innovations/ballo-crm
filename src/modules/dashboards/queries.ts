// dashboards module - VSI, forecast, charts.
// Owner: Dev B | Epic: E6 (docs/04-delivery/03-tickets.csv)
//
// Read queries (Prisma). The executive dashboard is company-wide: the roles allowed to see it
// (permission matrix, "Dashboards: executive") see every account.

import "server-only";

import { db } from "@/lib/db";
import { assertCan, type RbacUser } from "@/lib/rbac";

import type { Sector } from "@prisma/client";

import { arrAsOf, arrTrend, buildVsi, executiveKpis, forecastByMonth, productMix } from "./service";
import type { ExecutiveDashboard, SectorDrilldown, VsiRow } from "./types";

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

const OPEN = ["QUALIFY", "DISCOVER", "PROPOSE", "NEGOTIATE"] as const;

/**
 * One sector in detail (E6-03): its row of the index, its accounts by ARR, the ARR trend, the
 * product mix and its biggest open deals. Same permission as the index.
 */
export async function getSectorDrilldown(
  user: RbacUser,
  sector: Sector,
  now: Date = new Date(),
): Promise<SectorDrilldown> {
  const [vsi, accounts, products] = await Promise.all([
    getVsi(user, now),
    db.account.findMany({
      where: { sector },
      select: {
        id: true,
        name: true,
        city: true,
        lifecycle: true,
        subscriptions: {
          select: {
            productCode: true,
            annualValue: true,
            startDate: true,
            endDate: true,
            active: true,
          },
        },
        opportunities: {
          where: { stage: { in: [...OPEN] } },
          select: {
            id: true,
            name: true,
            stage: true,
            grade: true,
            score: true,
            amount: true,
            weightedValue: true,
          },
        },
      },
    }),
    db.product.findMany({ select: { code: true, name: true } }),
  ]);
  const subs = accounts.flatMap((a) => a.subscriptions);
  return {
    sector,
    vsi: vsi.find((r) => r.sector === sector)!,
    accounts: accounts
      .map((a) => ({
        id: a.id,
        name: a.name,
        city: a.city,
        lifecycle: a.lifecycle,
        arr: arrAsOf(a.subscriptions, now, now),
        openDeals: a.opportunities.length,
        pipeline: a.opportunities.reduce((n, o) => n + o.weightedValue, 0),
      }))
      .sort((a, b) => b.arr - a.arr || a.name.localeCompare(b.name)),
    trend: arrTrend(subs, now),
    mix: productMix(subs, new Map(products.map((p) => [p.code, p.name])), now),
    topDeals: accounts
      .flatMap((a) => a.opportunities.map((o) => ({ ...o, account: a.name })))
      .sort((a, b) => b.weightedValue - a.weightedValue || a.name.localeCompare(b.name))
      .slice(0, 5),
  };
}
