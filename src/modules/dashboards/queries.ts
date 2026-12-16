// dashboards module - VSI, forecast, charts.
// Owner: Dev B | Epic: E6 (docs/04-delivery/03-tickets.csv)
//
// Read queries (Prisma). The executive dashboard is company-wide: the roles allowed to see it
// (permission matrix, "Dashboards: executive") see every account.

import "server-only";

import { AppError } from "@/lib/errors";
import { tenantDb } from "@/lib/tenant-db";
import { accountReadFilter, assertCan, type RbacUser, opportunityReadFilter } from "@/lib/rbac";
import { getPipelines, getStageConfig } from "@/modules/pipeline/queries";
import { OPEN_STAGE_FILTER } from "@/modules/pipeline/types";
import { listSectorOptions } from "@/modules/sectors/queries";
import type { SectorKey } from "@/modules/sectors/types";
import { targetsFor } from "@/modules/targets/queries";
import { attainment, figuresFor, quarterPeriod } from "@/modules/targets/service";

import {
  arrAsOf,
  arrTrend,
  buildSalesDashboard,
  buildVsi,
  executiveKpis,
  forecastByMonth,
  productMix,
  topAccountsByArr,
  tourWinRates,
} from "./service";
import type { ExecutiveDashboard, SalesDashboard, SectorDrilldown, VsiRow } from "./types";

/**
 * The executive dashboard: KPI strip and monthly forecast (E6-01), top accounts by ARR and the
 * tour comparison (E6-04). Four queries, whatever the amount of data. Throws FORBIDDEN for a role without "dashboards.executive".
 */
export async function getExecutiveDashboard(
  user: RbacUser & { role: RbacUser["role"] },
  now: Date = new Date(),
): Promise<ExecutiveDashboard> {
  const db = tenantDb(user.organisationId);
  assertCan(user, "dashboards.executive");
  const [arr, deals, accounts, toured] = await Promise.all([
    db.subscription.aggregate({ where: { active: true }, _sum: { annualValue: true } }),
    db.opportunity.findMany({
      select: {
        id: true,
        name: true,
        accountId: true,
        stage: true,
        grade: true,
        score: true,
        amount: true,
        weightedValue: true,
        closeDate: true,
        createdAt: true,
        wonAt: true,
      },
    }),
    db.account.findMany({
      where: { subscriptions: { some: { active: true } } },
      select: {
        id: true,
        name: true,
        sector: true,
        subscriptions: {
          select: { annualValue: true, startDate: true, endDate: true, active: true },
        },
      },
    }),
    // E6-04: accounts that have attended a data-centre tour.
    db.engagementEvent.findMany({
      where: { type: "DC_TOUR", occurredAt: { lte: now } },
      distinct: ["accountId"],
      select: { accountId: true },
    }),
  ]);
  const dealsOf = new Map<string, typeof deals>();
  for (const d of deals) dealsOf.set(d.accountId, [...(dealsOf.get(d.accountId) ?? []), d]);
  return {
    kpis: executiveKpis({ arr: arr._sum.annualValue ?? 0, deals }, now),
    forecast: forecastByMonth(deals, now),
    topAccounts: topAccountsByArr(
      accounts.map((a) => ({ ...a, deals: dealsOf.get(a.id) ?? [] })),
      now,
    ),
    tour: tourWinRates(deals, new Set(toured.map((t) => t.accountId))),
  };
}

/**
 * The Vertical Sales Index (E6-02): every sector ranked by ARR with growth, weighted pipeline,
 * rank movement against last quarter and penetration. Two queries. Company-wide, so it needs
 * "dashboards.executive" (API spec: /vsi is for managers and above).
 */
export async function getVsi(user: RbacUser, now: Date = new Date()): Promise<VsiRow[]> {
  const db = tenantDb(user.organisationId);
  assertCan(user, "dashboards.executive");
  const [sectors, accounts, deals] = await Promise.all([
    listSectorOptions(db),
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
      sectors,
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

/**
 * One sector in detail (E6-03): its row of the index, its accounts by ARR, the ARR trend, the
 * product mix and its biggest open deals. Same permission as the index.
 */
export async function getSectorDrilldown(
  user: RbacUser,
  sector: SectorKey,
  now: Date = new Date(),
): Promise<SectorDrilldown> {
  const db = tenantDb(user.organisationId);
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
          where: { stage: OPEN_STAGE_FILTER },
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
  const row = vsi.find((r) => r.sector === sector);
  if (!row) throw new AppError("NOT_FOUND", "That sector isn't available.");
  const subs = accounts.flatMap((a) => a.subscriptions);
  return {
    sector,
    name: row.name,
    vsi: row,
    ranked: vsi.length,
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

/**
 * The sales dashboard (E6-05) from the deals the user may see: a rep their team's, a manager
 * everyone's. The same row filter as the kanban, so the stage totals match it.
 */
export async function getSalesDashboard(
  user: RbacUser,
  now: Date = new Date(),
): Promise<SalesDashboard> {
  const db = tenantDb(user.organisationId);
  assertCan(user, "records.view");
  const rows = await db.opportunity.findMany({
    where: { ...opportunityReadFilter(user) },
    select: {
      id: true,
      name: true,
      stage: true,
      grade: true,
      score: true,
      amount: true,
      weightedValue: true,
      ownerId: true,
      lastActivityAt: true,
      closeDate: true,
      pipelineKey: true,
      account: { select: { name: true } },
      owner: { select: { name: true } },
    },
  });
  // Page review (E22-05): each pipeline with deals in view, under its own stages.
  const pipelines = await getPipelines(db);
  const dashboard = buildSalesDashboard(
    rows.map(({ account, owner, ...r }) => ({ ...r, account: account.name, owner: owner.name })),
    now,
    await getStageConfig(db, pipelines),
    pipelines,
  );
  // E17-03: each rep's closed value this quarter against their quarter target.
  const quarter = quarterPeriod(now.getUTCFullYear(), Math.floor(now.getUTCMonth() / 3));
  const targets = await targetsFor(db, quarter);
  const byOwner: Record<
    string,
    { closed: number; target: number | null; attainment: number | null }
  > = {};
  for (const r of dashboard.leaderboard) {
    const { closed } = figuresFor(
      rows.filter((d) => d.ownerId === r.ownerId),
      quarter,
    );
    const target = targets.get(r.ownerId) ?? null;
    byOwner[r.ownerId] = { closed, target, attainment: attainment(closed, target) };
  }
  return { ...dashboard, quarterTargets: { label: quarter.label, byOwner } };
}
