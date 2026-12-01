// dashboards module - VSI, forecast, charts.
// Owner: Dev B | Epic: E6 (docs/04-delivery/03-tickets.csv)
//
// Types for this module. Enums come from Prisma - never string-literal a stage, grade or role.

import type { Grade, Stage } from "@prisma/client";

// ---------- Executive dashboard (E6-01) ----------

/** A deal as the forecast needs it. */
export type ForecastDeal = {
  id: string;
  stage: Stage;
  grade: Grade;
  /** Annual value in ngwee. */
  amount: number;
  /** The scoring engine's weighted value, in ngwee. */
  weightedValue: number;
  closeDate: Date;
  createdAt: Date;
  wonAt: Date | null;
};

export type Quarter = { from: Date; to: Date; label: string };

export type ExecutiveKpis = {
  /** Sum of active subscriptions, ngwee. */
  arr: number;
  /** Weighted value of every open deal. */
  weightedPipeline: number;
  openDeals: number;
  /** Open deals closing this calendar quarter: Gold and Platinum (commit), all (best case). */
  quarter: { label: string; commit: number; best: number };
  /** Won / (won + lost) by count over the last 12 months; null when nothing closed. */
  winRate: number | null;
  closedLast12Months: { won: number; lost: number };
  /** Mean days from created to won, for deals won in the last 12 months; null when none. */
  avgCycleDays: number | null;
};

export type ForecastMonth = {
  /** "2026-11". */
  key: string;
  /** "Nov", or "Jan 27" for the first month of another year. */
  label: string;
  current: boolean;
  /** Amount of Closed Won deals closing in the month. */
  closed: number;
  /** Weighted value of open Gold and Platinum deals closing in the month. */
  commit: number;
  /** Weighted value of all open deals closing in the month. */
  best: number;
};

export type ExecutiveDashboard = { kpis: ExecutiveKpis; forecast: ForecastMonth[] };
