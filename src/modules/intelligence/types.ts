// intelligence module - Scoring, grading, recommender, insights, LLM narration.
// Owner: Dev B | Epic: E4, E5 (docs/04-delivery/03-tickets.csv)
//
// Types and zod schemas for this module. Enums come from Prisma - never string-literal
// a stage, grade or role.

import type { CaseHold } from "@/modules/cases/types";
import type { CommitteeRole, EngagementType, Grade, Lifecycle } from "@prisma/client";

import type { StageKey } from "@/modules/pipeline/types";

// ---------- Scoring (E4-01), docs/01-product/02-scoring-and-grading-spec.md ----------

export const FACTOR_KEYS = [
  "stage",
  "committee",
  "engagement",
  "recency",
  "size",
  "health",
  "competitor",
  "budget",
] as const;
export type FactorKey = (typeof FACTOR_KEYS)[number];

/**
 * E22-07 (ADR-011): the factors a scoring profile may leave out, for an organisation whose
 * work does not have them (a church has no buying committee, a clinic no competitor flag).
 * Stage, engagement and recency always apply.
 */
export const OPTIONAL_FACTORS = ["committee", "size", "health", "competitor", "budget"] as const;
export type OptionalFactor = (typeof OPTIONAL_FACTORS)[number];

/** Which factors are left out of the score. None left out is the spec's formula, unchanged. */
export type ScoringProfile = { off: readonly OptionalFactor[] };

/** Every factor applies: the B2B formula of the scoring spec. */
export const FULL_SCORING: ScoringProfile = { off: [] };

/** One line of the explanation: what the factor is, its multiplier, and whether it helps. */
export type ScoreFactor = {
  key: FactorKey;
  label: string;
  /** The multiplier applied to the score (stage: `p_stage`). */
  value: number;
  /** "+" when the factor is where it should be, "-" when it holds the score down. */
  impact: "+" | "-";
};

/** The explanation payload from the spec; stored as JSON on `Opportunity.explanation`. */
export type ScoreExplanation = {
  score: number;
  grade: Grade;
  /** Whole ngwee. */
  weightedValue: number;
  factors: ScoreFactor[];
  nextBestActions: string[];
  /** Set when the grade was lowered one level for no activity in over 30 days. */
  downgradedFrom?: Grade;
  /** What stands between this deal and the next grade ("17 points to Platinum"). E4-03. */
  gradeNote?: string;
  /** The next best actions with the points each would add, biggest gain first. E4-03. */
  actions?: ScoreAction[];
};

/** Where clicking a next best action takes the rep. */
export type ActionTarget = "committee" | "activity" | "edit" | "engagement" | "account";

export type ScoreAction = {
  label: string;
  /** Points the score would gain if this were done; 0 when it only unlocks a grade. */
  gain: number;
  target: ActionTarget;
};

// ---------- Score tab (E4-03), design system "Score explanation" ----------

export type WaterfallRow = {
  key: FactorKey | "score";
  label: string;
  kind: "start" | "drop" | "total";
  /** Starting points, points removed (negative) or the final score. */
  points: number;
  /** Where the bar sits on the 0 to 100 track. */
  from: number;
  to: number;
};

export type ScoreHistoryPoint = { at: Date; score: number; grade: Grade };

/** Everything the Score tab shows. Built on the server; the UI computes nothing. */
export type ScoreView = {
  score: number;
  grade: Grade;
  weightedValue: number;
  summary: {
    stage: string;
    /** The stage's starting points (100 x p_stage). */
    start: number;
    /** The factor costing the most, in sentence case without a capital; null when none. */
    worst: string | null;
    /** How many other factors also hold the score down. */
    others: number;
  };
  /** Score now minus the score 24 hours ago; null when it did not move or there is no history. */
  change: number | null;
  waterfall: WaterfallRow[];
  waterfallText: string;
  factors: (ScoreFactor & { multiplier: string })[];
  gradeNote: string;
  actions: ScoreAction[];
  history: ScoreHistoryPoint[];
};

export type CommitteeFact = { role: CommitteeRole; engaged: boolean };

/** Everything the score is computed from. Plain values only, so the function stays pure. */
export type ScoreInput = {
  stage: StageKey;
  /** The organisation's win probability for that stage (E12-17); the standard list's when left out. */
  stageProbability?: number;
  /** The organisation's name for that stage; the spec's when left out. Only used in the label. */
  stageLabel?: string;
  /** Annual value in ngwee. */
  amount: number;
  committee: readonly CommitteeFact[];
  /** Account engagement score `e`, 0 to 100 (events in the last 90 days, capped). */
  engagementScore: number;
  /** How many events of each type are behind the engagement score; only used in the label. */
  engagementMix?: Partial<Record<EngagementType, number>>;
  /** Whole days since the deal's last activity. */
  daysSinceActivity: number;
  /** Median amount of the sector's deals, or null when there is nothing to compare with. */
  sectorMedianAmount: number | null;
  lifecycle: Lifecycle;
  /** Account health roll-up (lifecycle x escalations, E2-06); replaces the lifecycle value. */
  healthScore?: number;
  /** Open escalations behind that health score; only used in the label. */
  openEscalations?: number;
  competitorPresent: boolean;
  budgetConfirmed: boolean;
  /** E22-07: the factors that do not apply to this organisation; absent means all apply. */
  profile?: ScoringProfile;
};

// ---------- Grade badges (E4-04) ----------

/** One open deal on Account 360, with what its grade badge needs. */
export type AccountDeal = {
  id: string;
  name: string;
  stage: StageKey;
  grade: Grade;
  score: number;
  /** Annual value in ngwee. */
  amount: number;
};

// ---------- Focus List (E4-06), recommender spec "Opportunity ranking" ----------

export type UrgencyKind = "CLOSING_SOON" | "NEEDS_RESCUE" | "NONE";

export type Urgency = {
  kind: UrgencyKind;
  /** What the weighted value is multiplied by: 1.5, 1.2 or 1.0. */
  factor: number;
  /** The chip: "Closes in 12 days", "Quiet 18 days"; null when there is nothing urgent. */
  label: string | null;
};

/** An open deal as the ranking needs it. */
export type FocusDeal = {
  id: string;
  name: string;
  account: string;
  owner: string;
  stage: StageKey;
  /** The organisation's name for the stage (E12-17); the standard name when left out. */
  stageName?: string;
  grade: Grade;
  score: number;
  amount: number;
  weightedValue: number;
  closeDate: Date;
  lastActivityAt: Date;
  nextBestActions: string[];
  /** The deal's products; the one-liner may name these (E5-04). */
  productCodes?: string[];
};

export type FocusItem = FocusDeal & {
  rank: number;
  /** weightedValue x urgency, in whole ngwee. */
  priority: number;
  urgency: Urgency;
  /** One line on why this deal is on the list: the cached AI one-liner, else the template. */
  reason: string;
  /** "ai" when `reason` is a cached Brutus reply (E5-04); the template otherwise. */
  reasonSource?: "ai" | "template";
};

export type FocusList = { items: FocusItem[]; limit: number };

// ---------- Recommendations on Account 360 (E5-03) ----------

/** One recommendation card: the rule engine's output plus the words around it. */
export type RecommendationCard = {
  productCode: string;
  productName: string;
  /** 0.05 to 0.95. */
  probability: number;
  /** The product's annual list price, in ngwee. */
  estimatedValue: number;
  reasons: string[];
  narrative: string;
  /** "ai" when the text is a cached Brutus reply, "template" when it is the fallback. */
  narrativeSource: "ai" | "template";
  /** E19-05: an open High or Critical support case holds upsell; null when nothing does. */
  hold?: CaseHold | null;
};

/** What a new deal form starts with when it is opened from a recommendation (TC-42). */
export type OpportunityPrefill = {
  accountId: string;
  name: string;
  /** Annual value in ngwee. */
  amount: number;
  productCodes: string[];
};
