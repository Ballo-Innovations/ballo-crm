// dashboards module - VSI, forecast, charts.
// Owner: Dev B | Epic: E6 (docs/04-delivery/03-tickets.csv)
//
// Types for this module. Enums come from Prisma - never string-literal a stage, grade or role.

import type { Grade, Sector, Stage } from "@prisma/client";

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

// ---------- Vertical Sales Index (E6-02) ----------

export type VsiSubscription = {
  annualValue: number;
  startDate: Date;
  endDate: Date | null;
  active: boolean;
};

export type VsiAccount = { id: string; sector: Sector; subscriptions: VsiSubscription[] };

export type VsiRow = {
  sector: Sector;
  /** 1 is the sector with the most ARR. */
  rank: number;
  /** Rank at the start of this quarter; null when the sector had no ARR then. */
  priorRank: number | null;
  /** Places gained (positive) or lost (negative) since last quarter; null when new. */
  movement: number | null;
  /** Sum of active subscriptions, ngwee. */
  arr: number;
  /** (ARR now - ARR at the start of the quarter) / ARR then; null when there was none. */
  growthQoQ: number | null;
  /** The same against the same day last year. */
  growthYoY: number | null;
  /** Weighted value of the sector's open deals. */
  pipeline: number;
  accounts: number;
  /** Accounts with at least one active subscription. */
  customers: number;
  /** customers / accounts; null for a sector with no accounts. */
  penetration: number | null;
};

// ---------- Sector drilldown (E6-03) ----------

export type TrendPoint = { key: string; label: string; current: boolean; arr: number };

export type MixSlice = { code: string; name: string; arr: number; /** 0 to 1. */ share: number };

export type SectorDrilldown = {
  sector: Sector;
  /** The sector's row of the index. */
  vsi: VsiRow;
  accounts: {
    id: string;
    name: string;
    city: string | null;
    lifecycle: string;
    arr: number;
    openDeals: number;
    pipeline: number;
  }[];
  trend: TrendPoint[];
  mix: MixSlice[];
  topDeals: {
    id: string;
    name: string;
    account: string;
    stage: Stage;
    grade: Grade;
    score: number;
    amount: number;
    weightedValue: number;
  }[];
};
