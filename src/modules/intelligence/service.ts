// intelligence module - Scoring, grading, recommender, insights, LLM narration.
// Owner: Dev B | Epic: E4, E5 (docs/04-delivery/03-tickets.csv)
//
// Pure business logic - no DB access, no I/O. Unit tests live next to this file
// (`scoring.test.ts`).

import type { CommitteeRole, EngagementType, Grade, Lifecycle, Stage } from "@prisma/client";

import { COMMITTEE_ROLE_WEIGHT, committeeCoverage } from "@/modules/abm/service";
import { ENGAGEMENT_CAP } from "@/modules/engagement/service";
import { STAGE_PROBABILITY } from "@/modules/pipeline/service";

import type { CommitteeFact, FactorKey, ScoreExplanation, ScoreFactor, ScoreInput } from "./types";

export type { ScoreInput } from "./types";

// ---------- Scoring (E4-01) ----------
//
// docs/01-product/02-scoring-and-grading-spec.md. Every rule is a table; the formula is:
//
//   score = 100 * p_stage * (0.6 + 0.4 * c_bc) * (0.7 + 0.3 * e/100) * r * s * h * k * b
//   weighted_value = amount * p_stage * (0.8 + 0.4 * score/100)

const STAGE_LABEL: Record<Stage, string> = {
  QUALIFY: "Qualify",
  DISCOVER: "Discover",
  PROPOSE: "Propose",
  NEGOTIATE: "Negotiate",
  CLOSED_WON: "Closed won",
  CLOSED_LOST: "Closed lost",
};

/** Recency `r`: the first band whose `maxDays` covers the days since the last activity. */
export const RECENCY_BANDS: readonly { maxDays: number; factor: number }[] = [
  { maxDays: 7, factor: 1.0 },
  { maxDays: 14, factor: 0.8 },
  { maxDays: 30, factor: 0.5 },
  { maxDays: Number.POSITIVE_INFINITY, factor: 0.2 },
];

/** Deal size fit `s`: within 0.5x to 2x the sector median is 1.0, outside is 0.7. */
export const SIZE_FIT = { min: 0.5, max: 2, inside: 1.0, outside: 0.7 } as const;

/**
 * Account health `h` by lifecycle. The spec lists four stages; a churned account uses 0.2, the
 * value the seed has always stored for it.
 */
export const HEALTH_FACTOR: Record<Lifecycle, number> = {
  ACTIVE: 1.0,
  ONBOARDING: 0.9,
  PROSPECT: 0.8,
  AT_RISK: 0.5,
  CHURNED: 0.2,
};

const LIFECYCLE_LABEL: Record<Lifecycle, string> = {
  ACTIVE: "Active",
  ONBOARDING: "Onboarding",
  PROSPECT: "Prospect",
  AT_RISK: "At risk",
  CHURNED: "Churned",
};

// ---------- Account health roll-up (E2-06) ----------

/** Each open escalation takes this share off the account's health. */
export const ESCALATION_PENALTY = 0.1;

/**
 * An escalation is an engagement event whose `meta.escalation` is "OPEN"; resolving it sets
 * "RESOLVED". There is no ticketing model in schema v1, so this is the one place that says
 * what counts.
 */
export const ESCALATION_META_KEY = "escalation";
export const ESCALATION_OPEN = "OPEN";

export function isOpenEscalation(meta: unknown): boolean {
  if (!meta || typeof meta !== "object" || Array.isArray(meta)) return false;
  return (meta as Record<string, unknown>)[ESCALATION_META_KEY] === ESCALATION_OPEN;
}

/**
 * Account health = lifecycle x (1 - open escalations x 0.1), from 0 to 1, to two decimals
 * (scoring spec, "Account-level roll-ups").
 */
export function accountHealth(lifecycle: Lifecycle, openEscalations: number): number {
  const open = Math.max(0, Math.floor(openEscalations));
  const health = HEALTH_FACTOR[lifecycle] * Math.max(0, 1 - open * ESCALATION_PENALTY);
  return Math.round(health * 100) / 100;
}

/** Competitor present `k` and budget confirmed `b`. */
export const COMPETITOR_FACTOR = { none: 1.0, present: 0.85 } as const;
export const BUDGET_FACTOR = { confirmed: 1.0, unconfirmed: 0.7 } as const;

/** Lowest score for each grade, best first. Platinum and Gold have an extra rule each. */
export const GRADE_THRESHOLDS: readonly { grade: Grade; min: number }[] = [
  { grade: "PLATINUM", min: 75 },
  { grade: "GOLD", min: 55 },
  { grade: "SILVER", min: 35 },
  { grade: "BRONZE", min: 0 },
];

/** A grade drops one level when the deal has had no activity for more than this many days. */
export const STALE_DOWNGRADE_DAYS = 30;

/** Engagement at or above this counts as helping the score. */
const ENGAGEMENT_HEALTHY = 50;
/** A deal quiet for longer than this is holding its score down (the 0.5 and 0.2 bands). */
const RECENCY_HEALTHY_DAYS = 14;

/** The committee roles that add coverage, heaviest first. */
const COVERAGE_ROLES = (Object.keys(COMMITTEE_ROLE_WEIGHT) as CommitteeRole[])
  .filter((r) => COMMITTEE_ROLE_WEIGHT[r] > 0)
  .sort((a, b) => COMMITTEE_ROLE_WEIGHT[b] - COMMITTEE_ROLE_WEIGHT[a]);

const ROLE_SHORT: Partial<Record<CommitteeRole, string>> = {
  ECONOMIC_BUYER: "Economic buyer",
  CHAMPION: "Champion",
  TECHNICAL_BUYER: "Technical buyer",
  PROCUREMENT: "Procurement",
};

/** What to do about each missing committee role. */
const ROLE_ACTION: Partial<Record<CommitteeRole, string>> = {
  ECONOMIC_BUYER: "Identify the economic buyer",
  CHAMPION: "Find a champion inside the account",
  TECHNICAL_BUYER: "Add a technical stakeholder",
  PROCUREMENT: "Bring procurement into the deal",
};

/** What to do when a factor holds the score down. Committee actions come from ROLE_ACTION. */
const FACTOR_ACTION: Partial<Record<FactorKey, string>> = {
  engagement: "Book a data-centre tour or demo",
  recency: "Log a call or meeting this week",
  health: "Resolve the account's open issues",
  competitor: "Position against the competitor",
  budget: "Confirm budget owner",
};

const ENGAGEMENT_NOUN: Partial<Record<EngagementType, [string, string]>> = {
  DC_TOUR: ["DC tour", "DC tours"],
  DEMO: ["demo", "demos"],
  EVENT: ["event", "events"],
  MEETING: ["meeting", "meetings"],
  EMAIL_IN: ["email reply", "email replies"],
};

/** Multipliers are shown to four decimals (0.6 + 0.28 is 0.88, not 0.8800000000000001). */
const round4 = (n: number) => Math.round(n * 10_000) / 10_000;
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

export function recencyFactor(daysSinceActivity: number): number {
  return RECENCY_BANDS.find((b) => daysSinceActivity <= b.maxDays)!.factor;
}

export function sizeFitFactor(amount: number, sectorMedian: number | null): number {
  if (!sectorMedian || sectorMedian <= 0) return SIZE_FIT.inside;
  const ratio = amount / sectorMedian;
  return ratio >= SIZE_FIT.min && ratio <= SIZE_FIT.max ? SIZE_FIT.inside : SIZE_FIT.outside;
}

/** Whole days from `from` to `to`; never negative. */
export function daysBetween(from: Date, to: Date): number {
  return Math.max(0, Math.floor((to.getTime() - from.getTime()) / 86_400_000));
}

/** The middle value (the mean of the middle two for an even count); null for an empty list. */
export function median(values: readonly number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** `amount x p_stage x (0.8 + 0.4 x score/100)`, in whole ngwee. */
export function weightedValue(amount: number, stage: Stage, score: number): number {
  return Math.round(amount * STAGE_PROBABILITY[stage] * (0.8 + (0.4 * score) / 100));
}

/** One grade lower; Bronze stays Bronze. */
export function downgradeOnce(grade: Grade): Grade {
  const i = GRADE_THRESHOLDS.findIndex((t) => t.grade === grade);
  return GRADE_THRESHOLDS[Math.min(i + 1, GRADE_THRESHOLDS.length - 1)]!.grade;
}

type GradeFacts = { committee: readonly CommitteeFact[]; budgetConfirmed: boolean };

/** Extra rule per grade, on top of the score threshold. */
const GRADE_RULE: Partial<Record<Grade, (f: GradeFacts) => boolean>> = {
  PLATINUM: (f) =>
    f.budgetConfirmed && f.committee.some((m) => m.role === "ECONOMIC_BUYER" && m.engaged),
  GOLD: (f) => f.committee.some((m) => m.role === "CHAMPION"),
};

/** The grade the score and the extra rules earn, before the 30-day downgrade. */
export function earnedGrade(score: number, facts: GradeFacts): Grade {
  const earned = GRADE_THRESHOLDS.find(
    (t) => score >= t.min && (GRADE_RULE[t.grade]?.(facts) ?? true),
  );
  return earned!.grade;
}

/**
 * The grade for a score: the best grade whose threshold and extra rule are both met, lowered
 * one level when the deal has been quiet for more than 30 days.
 */
export function gradeFor(score: number, facts: GradeFacts, daysSinceActivity = 0): Grade {
  const earned = earnedGrade(score, facts);
  return daysSinceActivity > STALE_DOWNGRADE_DAYS ? downgradeOnce(earned) : earned;
}

function engagementLabel(e: number, mix: ScoreInput["engagementMix"]): string {
  const parts = Object.entries(ENGAGEMENT_NOUN).flatMap(([type, [one, many]]) => {
    const n = mix?.[type as EngagementType] ?? 0;
    if (n <= 0) return [];
    return [n === 1 ? one : `${n} ${many}`];
  });
  return `Engagement ${e}/100${parts.length ? ` (${parts.join(", ")})` : ""}`;
}

function escalationNote(open: number | undefined): string {
  if (!open || open <= 0) return "";
  return `, ${open} open ${open === 1 ? "escalation" : "escalations"}`;
}

function recencyLabel(days: number): string {
  if (days <= 0) return "Last activity today";
  return `Last activity ${days} ${days === 1 ? "day" : "days"} ago`;
}

/**
 * The opportunity score, grade, weighted value and the explanation behind them, exactly per the
 * scoring spec. Pure: the same input always gives the same output.
 */
export function computeScore(input: ScoreInput): ScoreExplanation {
  const pStage = STAGE_PROBABILITY[input.stage];
  const coverage = committeeCoverage(input.committee);
  const held = new Set(input.committee.map((m) => m.role));
  const missing = COVERAGE_ROLES.filter((r) => !held.has(r));
  const e = clamp(Math.round(input.engagementScore), 0, ENGAGEMENT_CAP);
  const days = Math.max(0, Math.floor(input.daysSinceActivity));
  const r = recencyFactor(days);
  const s = sizeFitFactor(input.amount, input.sectorMedianAmount);
  const h = clamp(input.healthScore ?? HEALTH_FACTOR[input.lifecycle], 0, 1);
  const k = input.competitorPresent ? COMPETITOR_FACTOR.present : COMPETITOR_FACTOR.none;
  const b = input.budgetConfirmed ? BUDGET_FACTOR.confirmed : BUDGET_FACTOR.unconfirmed;
  const committeeFactor = 0.6 + 0.4 * coverage;
  const engagementFactor = 0.7 + (0.3 * e) / 100;

  const score = clamp(
    Math.round(100 * pStage * committeeFactor * engagementFactor * r * s * h * k * b),
    0,
    100,
  );

  const sign = (good: boolean): "+" | "-" => (good ? "+" : "-");
  const factors: ScoreFactor[] = [
    {
      key: "stage",
      label: `Stage: ${STAGE_LABEL[input.stage]}`,
      value: pStage,
      impact: sign(pStage >= 0.5),
    },
    {
      key: "committee",
      label:
        `Committee coverage ${Math.round(coverage * 100)}%` +
        (missing.length ? ` (no ${missing.map((m) => ROLE_SHORT[m]).join(", ")})` : ""),
      value: round4(committeeFactor),
      impact: sign(missing.length === 0),
    },
    {
      key: "engagement",
      label: engagementLabel(e, input.engagementMix),
      value: round4(engagementFactor),
      impact: sign(e >= ENGAGEMENT_HEALTHY),
    },
    {
      key: "recency",
      label: recencyLabel(days),
      value: r,
      impact: sign(days <= RECENCY_HEALTHY_DAYS),
    },
    {
      key: "size",
      label:
        s === SIZE_FIT.inside ? "Deal size fits the sector" : "Deal size is unusual for the sector",
      value: s,
      impact: sign(s === SIZE_FIT.inside),
    },
    {
      key: "health",
      label: `Account health: ${LIFECYCLE_LABEL[input.lifecycle]}${escalationNote(input.openEscalations)}`,
      value: h,
      impact: sign(h >= 0.9),
    },
    {
      key: "competitor",
      label: input.competitorPresent ? "Competitor present" : "No competitor",
      value: k,
      impact: sign(!input.competitorPresent),
    },
    {
      key: "budget",
      label: input.budgetConfirmed ? "Budget confirmed" : "Budget not confirmed",
      value: b,
      impact: sign(input.budgetConfirmed),
    },
  ];

  const actions: string[] = missing.map((m) => ROLE_ACTION[m]!);
  // Only worth saying when it is the thing between this deal and Platinum.
  const buyerEngaged = input.committee.some((m) => m.role === "ECONOMIC_BUYER" && m.engaged);
  if (score >= GRADE_THRESHOLDS[0]!.min && held.has("ECONOMIC_BUYER") && !buyerEngaged) {
    actions.push("Engage the economic buyer");
  }
  for (const f of factors) {
    const action = FACTOR_ACTION[f.key];
    if (f.impact === "-" && action) actions.push(action);
  }

  const earned = earnedGrade(score, input);
  const grade = gradeFor(score, input, days);
  return {
    score,
    grade,
    weightedValue: weightedValue(input.amount, input.stage, score),
    factors,
    nextBestActions: actions,
    ...(grade !== earned ? { downgradedFrom: earned } : {}),
  };
}
