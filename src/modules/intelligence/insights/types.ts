// intelligence module, insights - types for the automated insights feed (E5-06).
// Spec: docs/01-product/04-cross-sell-recommender-spec.md, "Automated insights feed".

import type { Grade, InsightSeverity, Lifecycle } from "@prisma/client";

import type { StageKey } from "@/modules/pipeline/types";
import type { SectorKey } from "@/modules/sectors/types";

export const INSIGHT_TYPES = [
  "QUIET_HIGH_GRADE",
  "STALE_DEALS",
  "CLOSING_WITHOUT_BUDGET",
  "NO_ECONOMIC_BUYER",
  "SECTOR_PIPELINE",
  "RENEWAL_CROSS_SELL",
  "TOUR_CONVERSION",
  "AT_RISK_ACCOUNT",
  "SECTOR_WHITESPACE",
  "CONTRACT_RENEWAL",
  "OPEN_CASE",
  "HANDOVER_OVERDUE",
] as const;
export type InsightType = (typeof INSIGHT_TYPES)[number];

/** One generated insight, before it is stored. `key` identifies it from one run to the next. */
export type InsightDraft = {
  type: InsightType;
  severity: InsightSeverity;
  title: string;
  body: string;
  linkHref: string;
  accountId: string | null;
};

/** Everything the rules read, as plain values, so the generator stays pure. */
export type InsightSnapshot = {
  now: Date;
  /** The organisation's names for its sectors (E12-15); the standard names when left out. */
  sectorNames?: ReadonlyMap<SectorKey, string>;
  /** The organisation's currency (E12-16); kwacha when left out. Amounts are minor units of it. */
  currency?: string;
  /** E20-05: the organisation's word for a visit (DC_TOUR); "Data-centre tour" when left out. */
  visitLabel?: string;
  /** The organisation's last open stage (E12-17); Negotiate, the standard one, when left out. */
  finalStage?: { key: StageKey; name: string };
  deals: {
    id: string;
    stage: StageKey;
    grade: Grade;
    amount: number;
    weightedValue: number;
    budgetConfirmed: boolean;
    closeDate: Date;
    lastActivityAt: Date;
    accountId: string;
    sector: SectorKey;
    hasEconomicBuyer: boolean;
  }[];
  accounts: {
    id: string;
    name: string;
    sector: SectorKey;
    lifecycle: Lifecycle;
    /** Sum of active subscriptions, ngwee. */
    arr: number;
    /** Attended a data-centre tour at any time. */
    toured: boolean;
    /** Days until the nearest active contract ends, when that is within 90 days. */
    renewsInDays: number | null;
    /** The account's best recommendation, if it has one. */
    topRecommendation: { productName: string; probability: number } | null;
    /** List price of everything recommended to the account. */
    whitespaceValue: number;
  }[];
  /** Handovers with steps past their due date (E19-04). */
  overdueHandovers?: {
    accountId: string;
    accountName: string;
    dealName: string;
    /** The overdue steps, earliest due first. */
    steps: string[];
  }[];
  /** Open High and Critical support cases (E19-05). */
  openCases?: {
    caseId: string;
    subject: string;
    severity: "HIGH" | "CRITICAL";
    accountId: string;
    accountName: string;
  }[];
  /** Signed or active contracts ending within 90 days (E7-06). */
  renewals?: {
    contractId: string;
    title: string;
    accountId: string;
    accountName: string;
    endDate: Date;
    /** Its open renewal lead (E13-17): the insight names it instead of being a second reminder. */
    leadId?: string | null;
  }[];
};

export type InsightRow = InsightDraft & { id: string; createdAt: Date };
