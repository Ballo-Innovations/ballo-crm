// dashboards module - VSI, forecast, charts.
// Owner: Dev B | Epic: E6 (docs/04-delivery/03-tickets.csv)
//
// Types for this module. Enums come from Prisma - never string-literal a stage, grade or role.

import type { Grade } from "@prisma/client";

import type { StageKey } from "@/modules/pipeline/types";
import type { SectorKey } from "@/modules/sectors/types";

// ---------- Executive dashboard (E6-01) ----------

/** A deal as the forecast needs it. */
export type ForecastDeal = {
  id: string;
  stage: StageKey;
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

export type ExecutiveDashboard = {
  kpis: ExecutiveKpis;
  forecast: ForecastMonth[];
  /** Top accounts by ARR and the tour comparison (E6-04). */
  topAccounts: TopAccount[];
  tour: TourWinRates;
};

// ---------- Top accounts and tour conversion (E6-04) ----------

export type TopAccount = {
  rank: number;
  id: string;
  name: string;
  sector: SectorKey;
  /** Sum of active subscriptions, ngwee. */
  arr: number;
  /** The open deal with the biggest amount, for its grade badge; null with no open deal. */
  biggestDeal: { id: string; name: string; grade: Grade; score: number; amount: number } | null;
};

export type WinRate = {
  won: number;
  lost: number;
  /** Null with no closed deals. */ rate: number | null;
};

export type TourWinRates = {
  /** Closed deals on accounts that attended a data-centre tour. */
  withTour: WinRate;
  withoutTour: WinRate;
  /** How many times more often toured accounts win; null when it cannot be said. */
  multiple: number | null;
};

// ---------- Vertical Sales Index (E6-02) ----------

export type VsiSubscription = {
  annualValue: number;
  startDate: Date;
  endDate: Date | null;
  active: boolean;
};

export type VsiAccount = { id: string; sector: SectorKey; subscriptions: VsiSubscription[] };

export type VsiRow = {
  sector: SectorKey;
  /** The organisation's name for the sector (E12-15). */
  name: string;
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
  sector: SectorKey;
  /** The organisation's name for the sector (E12-15). */
  name: string;
  /** The sector's row of the index. */
  vsi: VsiRow;
  /** How many sectors the index ranks, for "Rank 2 of 8". */
  ranked: number;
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
    stage: StageKey;
    grade: Grade;
    score: number;
    amount: number;
    weightedValue: number;
  }[];
};

// ---------- Sales dashboard (E6-05) ----------

export type SalesDeal = {
  id: string;
  name: string;
  account: string;
  stage: StageKey;
  grade: Grade;
  score: number;
  amount: number;
  weightedValue: number;
  ownerId: string;
  owner: string;
  lastActivityAt: Date;
  /** The deal's pipeline (E22-05); absent means the main one. */
  pipelineKey?: string;
};

/** A rep's closed value this quarter against their quarter target (E17-03). */
export type QuarterAttainment = {
  closed: number;
  /** Null when no target is set for the quarter. */
  target: number | null;
  attainment: number | null;
};

export type SalesDashboard = {
  /** Per owner id, this quarter's closed value and target; the leaderboard shows it (E17-03). */
  quarterTargets?: { label: string; byOwner: Record<string, QuarterAttainment> };
  /**
   * The pipelines with deals in view, in order; the main one when there are none (page review).
   * The stages and the funnel below cover only these.
   */
  pipelines: { key: string; name: string }[];
  /**
   * The open stages of the pipelines in view, in order, with the same count, total and weighted
   * as the kanban's columns. `pipeline` names a stage's pipeline when it is not the main one.
   */
  stages: { stage: StageKey; count: number; total: number; weighted: number; pipeline?: string }[];
  open: { count: number; total: number; weighted: number };
  /**
   * Deals that reached each step, and the share that moved on from the step before: one run of
   * steps per pipeline in view, each ending in won under that pipeline's name.
   */
  funnel: {
    step: StageKey;
    label: string;
    count: number;
    fromPrevious: number | null;
    pipeline?: string;
  }[];
  /** Open deals with no activity for more than 14 days, quietest first (the first eight). */
  stale: {
    id: string;
    name: string;
    account: string;
    owner: string;
    stage: StageKey;
    amount: number;
    daysQuiet: number;
  }[];
  staleCount: number;
  grades: { grade: Grade; count: number; share: number }[];
  leaderboard: {
    rank: number;
    ownerId: string;
    owner: string;
    /** Amount of deals won. */
    won: number;
    wonCount: number;
    openCount: number;
    weightedPipeline: number;
    winRate: number | null;
  }[];
};
