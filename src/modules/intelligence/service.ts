// intelligence module - Scoring, grading, recommender, insights, LLM narration.
// Owner: Dev B | Epic: E4, E5 (docs/04-delivery/03-tickets.csv)
//
// Pure business logic - no DB access, no I/O. Unit tests live next to this file
// (`scoring.test.ts`).

import type { CommitteeRole, EngagementType, Grade, Lifecycle, Role } from "@prisma/client";

import { DEFAULT_TIME_ZONE, toISODate, zonedTime } from "@/lib/dates";
import { DEFAULT_LOCALE, type OrganisationLocale } from "@/lib/format";
import { formatMoney } from "@/lib/money";

import { COMMITTEE_ROLE_WEIGHT, committeeCoverage } from "@/modules/abm/service";
import { ENGAGEMENT_CAP } from "@/modules/engagement/service";
import {
  closeDateLabel,
  DEFAULT_STAGE_CONFIG,
  stageName,
  stageProbability,
} from "@/modules/pipeline/service";
import type { StageKey } from "@/modules/pipeline/types";

import type {
  ActionTarget,
  CommitteeFact,
  FactorKey,
  FocusDeal,
  FocusItem,
  ScoreAction,
  ScoreExplanation,
  ScoreFactor,
  ScoreHistoryPoint,
  ScoreInput,
  ScoreView,
  Urgency,
  WaterfallRow,
  OptionalFactor,
  ScoringProfile,
} from "./types";
import { OPTIONAL_FACTORS } from "./types";

export type { FocusDeal, ScoreInput } from "./types";

// ---------- Scoring (E4-01) ----------
//
// docs/01-product/02-scoring-and-grading-spec.md. Every rule is a table; the formula is:
//
//   score = 100 * p_stage * (0.6 + 0.4 * c_bc) * (0.7 + 0.3 * e/100) * r * s * h * k * b
//   weighted_value = amount * p_stage * (0.8 + 0.4 * score/100)

/** The standard name of a stage, where the caller did not give the organisation's own. */
const standardStageName = (stage: StageKey) => stageName(DEFAULT_STAGE_CONFIG, stage);

/** The standard `p_stage`, where the caller did not give the organisation's own. */
const standardProbability = (stage: StageKey) => stageProbability(DEFAULT_STAGE_CONFIG, stage);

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

/** What to do when a factor holds the score down, and which form does it. */
const FACTOR_ACTION: Partial<Record<FactorKey, { label: string; target: ActionTarget }>> = {
  engagement: { label: "Book a data-centre tour or demo", target: "engagement" },
  recency: { label: "Log a call or meeting this week", target: "activity" },
  health: { label: "Resolve the account's open issues", target: "account" },
  competitor: { label: "Position against the competitor", target: "activity" },
  budget: { label: "Confirm budget owner", target: "edit" },
};

/** A data-centre tour is the biggest single engagement event; the what-if for that action. */
const TOUR_POINTS = 25;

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

/**
 * `amount x p_stage x (0.8 + 0.4 x score/100)`, in whole ngwee. `pStage` is the organisation's
 * probability for the stage (E12-17); left out, the standard list's.
 */
export function weightedValue(
  amount: number,
  stage: StageKey,
  score: number,
  pStage: number = standardProbability(stage),
): number {
  return Math.round(amount * pStage * (0.8 + (0.4 * score) / 100));
}

/** One grade lower; Bronze stays Bronze. */
export function downgradeOnce(grade: Grade): Grade {
  const i = GRADE_THRESHOLDS.findIndex((t) => t.grade === grade);
  return GRADE_THRESHOLDS[Math.min(i + 1, GRADE_THRESHOLDS.length - 1)]!.grade;
}

type GradeFacts = {
  committee: readonly CommitteeFact[];
  budgetConfirmed: boolean;
  /** E22-07: a rule about a factor the organisation does not use is met by default. */
  profile?: ScoringProfile;
};

const applies = (f: { profile?: ScoringProfile }, factor: OptionalFactor) =>
  !f.profile?.off.includes(factor);

/**
 * Extra rule per grade, on top of the score threshold. Each part of a rule is about one
 * factor; a part whose factor is left out of the organisation's scoring profile does not apply.
 */
const GRADE_RULE: Partial<Record<Grade, (f: GradeFacts) => boolean>> = {
  PLATINUM: (f) =>
    (!applies(f, "budget") || f.budgetConfirmed) &&
    (!applies(f, "committee") || f.committee.some((m) => m.role === "ECONOMIC_BUYER" && m.engaged)),
  GOLD: (f) => !applies(f, "committee") || f.committee.some((m) => m.role === "CHAMPION"),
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
  const pStage = input.stageProbability ?? standardProbability(input.stage);
  const coverage = committeeCoverage(input.committee);
  const held = new Set(input.committee.map((m) => m.role));
  const missing = COVERAGE_ROLES.filter((r) => !held.has(r));
  const e = clamp(Math.round(input.engagementScore), 0, ENGAGEMENT_CAP);
  const days = Math.max(0, Math.floor(input.daysSinceActivity));
  const r = recencyFactor(days);
  // E22-07: a factor left out of the organisation's profile multiplies by 1 and is not shown.
  // With no profile every factor applies and this is the spec's formula, number for number.
  const on = (factor: OptionalFactor) => applies(input, factor);
  const s = on("size") ? sizeFitFactor(input.amount, input.sectorMedianAmount) : 1;
  const h = on("health") ? clamp(input.healthScore ?? HEALTH_FACTOR[input.lifecycle], 0, 1) : 1;
  const k = !on("competitor")
    ? 1
    : input.competitorPresent
      ? COMPETITOR_FACTOR.present
      : COMPETITOR_FACTOR.none;
  const b = !on("budget")
    ? 1
    : input.budgetConfirmed
      ? BUDGET_FACTOR.confirmed
      : BUDGET_FACTOR.unconfirmed;
  const committeeFactor = on("committee") ? 0.6 + 0.4 * coverage : 1;
  const engagementFactor = 0.7 + (0.3 * e) / 100;

  const score = clamp(
    Math.round(100 * pStage * committeeFactor * engagementFactor * r * s * h * k * b),
    0,
    100,
  );

  const sign = (good: boolean): "+" | "-" => (good ? "+" : "-");
  const everyFactor: ScoreFactor[] = [
    {
      key: "stage",
      label: `Stage: ${input.stageLabel ?? standardStageName(input.stage)}`,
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
  const factors = everyFactor.filter(
    (f) => !(OPTIONAL_FACTORS as readonly string[]).includes(f.key) || on(f.key as OptionalFactor),
  );

  // Next best actions, in factor order, each with the points it would add: the same formula
  // with that one factor repaired (a missing role added, a tour logged, the budget confirmed).
  const product = (over: Partial<Record<FactorKey, number>>) =>
    clamp(
      Math.round(
        100 *
          pStage *
          (over.committee ?? committeeFactor) *
          (over.engagement ?? engagementFactor) *
          (over.recency ?? r) *
          s *
          (over.health ?? h) *
          (over.competitor ?? k) *
          (over.budget ?? b),
      ),
      0,
      100,
    );
  const repaired: Partial<Record<FactorKey, number>> = {
    engagement: 0.7 + (0.3 * Math.min(ENGAGEMENT_CAP, e + TOUR_POINTS)) / 100,
    recency: RECENCY_BANDS[0]!.factor,
    health: HEALTH_FACTOR[input.lifecycle],
    competitor: COMPETITOR_FACTOR.none,
    budget: BUDGET_FACTOR.confirmed,
  };
  const actions: ScoreAction[] = (on("committee") ? missing : []).map((m) => ({
    label: ROLE_ACTION[m]!,
    gain:
      product({ committee: 0.6 + 0.4 * Math.min(1, coverage + COMMITTEE_ROLE_WEIGHT[m]) }) - score,
    target: "committee",
  }));
  // Only worth saying when it is the thing between this deal and Platinum.
  const buyerEngaged = input.committee.some((m) => m.role === "ECONOMIC_BUYER" && m.engaged);
  if (
    on("committee") &&
    score >= GRADE_THRESHOLDS[0]!.min &&
    held.has("ECONOMIC_BUYER") &&
    !buyerEngaged
  ) {
    actions.push({ label: "Engage the economic buyer", gain: 0, target: "committee" });
  }
  for (const f of factors) {
    const action = FACTOR_ACTION[f.key];
    if (f.impact === "-" && action) {
      actions.push({
        label: action.label,
        gain: Math.max(0, product({ [f.key]: repaired[f.key] }) - score),
        target: action.target,
      });
    }
  }

  const earned = earnedGrade(score, input);
  const grade = gradeFor(score, input, days);
  const explanation: ScoreExplanation = {
    score,
    grade,
    weightedValue: weightedValue(input.amount, input.stage, score, pStage),
    factors,
    nextBestActions: actions.map((a) => a.label),
    ...(grade !== earned ? { downgradedFrom: earned } : {}),
    // Stable sort: equal gains keep their factor order.
    actions: [...actions].sort((x, y) => y.gain - x.gain),
  };
  return { ...explanation, gradeNote: gradeNoteFor(explanation, input) };
}

// ---------- Score tab (E4-03) ----------

const GRADE_NAME: Record<Grade, string> = {
  PLATINUM: "Platinum",
  GOLD: "Gold",
  SILVER: "Silver",
  BRONZE: "Bronze",
};

/** What each grade's extra rule needs, in words. */
const GRADE_RULE_NEEDS: Partial<Record<Grade, string>> = {
  PLATINUM: "the economic buyer engaged",
  GOLD: "a champion",
};

const points = (n: number) => `${n} ${n === 1 ? "point" : "points"}`;

/**
 * The line above the grade scale: why the grade was lowered, "Top grade", the rule that is
 * missing when the score is already high enough, or the points to the next grade.
 */
export function gradeNoteFor(
  e: Pick<ScoreExplanation, "score" | "grade" | "downgradedFrom">,
  facts?: Pick<ScoreInput, "committee" | "budgetConfirmed" | "daysSinceActivity" | "profile">,
): string {
  if (facts && facts.daysSinceActivity > STALE_DOWNGRADE_DAYS) {
    const days = Math.floor(facts.daysSinceActivity);
    return e.downgradedFrom
      ? `Lowered one grade: no activity for ${days} days`
      : `No activity for ${days} days: grades drop one level after ${STALE_DOWNGRADE_DAYS} (Bronze stays Bronze)`;
  }
  const earned = e.downgradedFrom ?? e.grade;
  const i = GRADE_THRESHOLDS.findIndex((t) => t.grade === earned);
  if (i <= 0) return "Top grade";
  const next = GRADE_THRESHOLDS[i - 1]!;
  if (e.score < next.min) return `${points(next.min - e.score)} to ${GRADE_NAME[next.grade]}`;
  // E22-07: only the parts of the rule about factors this organisation uses are asked for.
  const wants: string[] = [];
  const uses = (factor: OptionalFactor) => !facts || applies(facts, factor);
  const rule = GRADE_RULE_NEEDS[next.grade];
  if (rule && uses("committee")) wants.push(rule);
  if (next.grade === "PLATINUM" && facts && uses("budget") && !facts.budgetConfirmed) {
    wants.push("budget confirmed");
  }
  if (!wants.length)
    return `${points(Math.max(0, next.min - e.score))} to ${GRADE_NAME[next.grade]}`;
  return `Needs ${wants.join(" and ")} for ${GRADE_NAME[next.grade]}`;
}

const FACTOR_SHORT: Record<FactorKey, string> = {
  stage: "Stage",
  committee: "Committee",
  engagement: "Engagement",
  recency: "Recency",
  size: "Deal size",
  health: "Health",
  competitor: "Competitor",
  budget: "Budget",
};

const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
const DAY_MS = 86_400_000;

/**
 * The Score tab's view model, built from the stored explanation and the deal's score history:
 * summary sentence parts, the waterfall, all eight factors, the grade note, the top three
 * actions and the history for the sparkline.
 */
export function toScoreView(
  e: ScoreExplanation,
  history: readonly ScoreHistoryPoint[],
  now: Date,
): ScoreView {
  const stage = e.factors.find((f) => f.key === "stage");
  const start = Math.round(100 * (stage?.value ?? 0));

  // Walk the factors in order, keeping the running product and its rounded value, so the
  // drops always add up to start minus score.
  const waterfall: WaterfallRow[] = [
    { key: "stage", label: FACTOR_SHORT.stage, kind: "start", points: start, from: 0, to: start },
  ];
  let exact = 100 * (stage?.value ?? 0);
  let shown = start;
  const rest = e.factors.filter((f) => f.key !== "stage");
  rest.forEach((f, i) => {
    exact *= f.value;
    const next = i === rest.length - 1 ? e.score : Math.min(shown, Math.round(exact));
    if (next < shown) {
      waterfall.push({
        key: f.key,
        label: FACTOR_SHORT[f.key],
        kind: "drop",
        points: next - shown,
        from: next,
        to: shown,
      });
    }
    shown = next;
  });
  waterfall.push({
    key: "score",
    label: "Score",
    kind: "total",
    points: e.score,
    from: 0,
    to: e.score,
  });

  const drops = waterfall.filter((r) => r.kind === "drop");
  const worstRow = drops.reduce<WaterfallRow | null>(
    (worst, r) => (!worst || r.points < worst.points ? r : worst),
    null,
  );
  const worst = worstRow ? e.factors.find((f) => f.key === worstRow.key)! : null;

  const sorted = [...history].sort((a, b) => a.at.getTime() - b.at.getTime());
  const dayAgo = now.getTime() - DAY_MS;
  const before = sorted.filter((h) => h.at.getTime() <= dayAgo).at(-1);
  const change = before && before.score !== e.score ? e.score - before.score : null;

  return {
    score: e.score,
    grade: e.grade,
    weightedValue: e.weightedValue,
    summary: {
      stage: (stage?.label ?? "").replace(/^Stage: /, ""),
      start,
      worst: worst ? lowerFirst(worst.label) : null,
      others: Math.max(0, drops.length - 1),
    },
    change,
    waterfall,
    waterfallText: waterfall
      .map((r) =>
        r.kind === "drop"
          ? `${r.label.toLowerCase()} minus ${-r.points}`
          : `${r.label} ${r.points}`,
      )
      .join(", ")
      .replace(", Score ", ", score "),
    factors: e.factors.map((f) => ({ ...f, multiplier: f.value.toFixed(2) })),
    gradeNote: e.gradeNote ?? gradeNoteFor(e),
    actions: (
      e.actions ??
      e.nextBestActions.map((label) => ({ label, gain: 0, target: "committee" as ActionTarget }))
    ).slice(0, 3),
    history: sorted,
  };
}

// ---------- Nightly job (E4-05) ----------

/**
 * The nightly recompute runs after this hour of the organisation's own night (E12-16): 02:00
 * in its time zone, which is 00:00 UTC in Lusaka.
 */
export const NIGHTLY_LOCAL_HOUR = 2;

/**
 * Whether the nightly job should run now for an organisation in this time zone: the most recent
 * run time (tonight's 02:00 local, or last night's when tonight's has not come yet) has passed
 * and no run has happened since. A manual run counts, and an app that was down at the hour
 * catches up when it is back.
 */
export function nightlyDue(
  now: Date,
  lastRunAt: Date | null,
  timeZone: string = DEFAULT_TIME_ZONE,
): boolean {
  const today = toISODate(now, { timeZone });
  let slot = zonedTime(today, NIGHTLY_LOCAL_HOUR, timeZone);
  if (slot.getTime() > now.getTime()) {
    const yesterday = new Date(Date.parse(`${today}T12:00:00Z`) - 86_400_000);
    slot = zonedTime(yesterday.toISOString().slice(0, 10), NIGHTLY_LOCAL_HOUR, timeZone);
  }
  return !lastRunAt || lastRunAt.getTime() < slot.getTime();
}

/**
 * Scheduled jobs run on deployed environments and stay off on a laptop and in CI, where a job
 * that rescores records in the middle of a test would make it flaky. `JOBS_ENABLED=true|false`
 * overrides either way (docker compose turns it on for the offline demo).
 */
export function jobsEnabled(env: { APP_ENV?: string; JOBS_ENABLED?: string }): boolean {
  if (env.JOBS_ENABLED === "true") return true;
  if (env.JOBS_ENABLED === "false") return false;
  return env.APP_ENV === "dev" || env.APP_ENV === "stage" || env.APP_ENV === "prod";
}

// ---------- Focus List (E4-06) ----------
//
// Recommender spec, "Opportunity ranking": priority = weightedValue x urgency.

/** Urgency rules, most urgent first; the first that applies wins. */
export const URGENCY = {
  /** The close date is under this many days away (or already past). */
  closingSoon: { underDays: 30, factor: 1.5 },
  /** No activity for more than this many days: the deal needs rescue. */
  needsRescue: { overDays: 14, factor: 1.2 },
  none: { factor: 1.0 },
} as const;

/** How many deals the list shows: the top 5 for a rep, the top 10 for everyone else. */
export const FOCUS_LIMIT = { rep: 5, manager: 10 } as const;

export function focusLimit(role: Role): number {
  return role === "REP" ? FOCUS_LIMIT.rep : FOCUS_LIMIT.manager;
}

export function urgencyFor(
  deal: Pick<FocusDeal, "closeDate" | "lastActivityAt">,
  now: Date,
  timeZone: string = DEFAULT_TIME_ZONE,
): Urgency {
  const closesIn = (deal.closeDate.getTime() - now.getTime()) / DAY_MS;
  if (closesIn < URGENCY.closingSoon.underDays) {
    return {
      kind: "CLOSING_SOON",
      factor: URGENCY.closingSoon.factor,
      label: closeDateLabel(deal.closeDate, now, timeZone),
    };
  }
  const quiet = daysBetween(deal.lastActivityAt, now);
  if (quiet > URGENCY.needsRescue.overDays) {
    return {
      kind: "NEEDS_RESCUE",
      factor: URGENCY.needsRescue.factor,
      label: `Quiet ${quiet} days`,
    };
  }
  return { kind: "NONE", factor: URGENCY.none.factor, label: null };
}

const sentenceCase = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

/**
 * The one line on a Focus List row: why the deal is here and what to do next. Deterministic
 * text; E5-04 swaps in the AI one-liner and keeps this as its fallback.
 */
export function focusReason(
  deal: FocusDeal,
  now: Date,
  locale: OrganisationLocale = DEFAULT_LOCALE,
): string {
  const urgency = urgencyFor(deal, now, locale.timeZone);
  const why =
    urgency.kind === "CLOSING_SOON"
      ? `${urgency.label}.`
      : urgency.kind === "NEEDS_RESCUE"
        ? `Quiet for ${daysBetween(deal.lastActivityAt, now)} days, needs rescue.`
        : `${GRADE_NAME[deal.grade]} deal in ${deal.stageName ?? standardStageName(deal.stage)}, ${formatMoney(deal.weightedValue, locale.currency, { compact: true })} weighted.`;
  const next = deal.nextBestActions[0];
  return next ? `${why} Next: ${sentenceCase(next)}.` : why;
}

/**
 * The ranked list: every open deal's priority (weighted value x urgency), highest first, cut
 * to the top `limit`. Ties go to the bigger weighted value, then the name, so the order is
 * stable from one load to the next.
 */
export function rankFocus(
  deals: readonly FocusDeal[],
  now: Date,
  limit: number,
  locale: OrganisationLocale = DEFAULT_LOCALE,
): FocusItem[] {
  return deals
    .map((d) => {
      const urgency = urgencyFor(d, now, locale.timeZone);
      return { ...d, urgency, priority: Math.round(d.weightedValue * urgency.factor) };
    })
    .sort(
      (a, b) =>
        b.priority - a.priority ||
        b.weightedValue - a.weightedValue ||
        a.name.localeCompare(b.name),
    )
    .slice(0, limit)
    .map((d, i) => ({ ...d, rank: i + 1, reason: focusReason(d, now, locale) }));
}

// ---------- Playbook from grade gaps (E3-05) ----------

/** A generated playbook task is due this many days after it is created. */
export const PLAYBOOK_DUE_DAYS = 7;

type PlaybookItem = { task: string; done: boolean; dueDate: string | null };

/**
 * Turns the gaps in an account's open deals into playbook tasks: one per next best action per
 * deal ("Add a technical stakeholder (Kafue Bank - DRaaS)"), due in a week. The tasks already
 * on the playbook stay as they are, done or not; a task that is already there is not added
 * again, so generating twice changes nothing.
 */
export function playbookFromGaps(
  deals: readonly { name: string; nextBestActions: readonly string[] }[],
  existing: readonly PlaybookItem[],
  today: Date,
): { playbook: PlaybookItem[]; added: number } {
  const key = (task: string) => task.trim().replace(/\s+/g, " ").toLowerCase();
  const have = new Set(existing.map((t) => key(t.task)));
  const dueDate = new Date(today.getTime() + PLAYBOOK_DUE_DAYS * DAY_MS).toISOString().slice(0, 10);
  const fresh: PlaybookItem[] = [];
  for (const deal of deals) {
    for (const action of deal.nextBestActions) {
      const task = `${action} (${deal.name})`;
      if (have.has(key(task))) continue;
      have.add(key(task));
      fresh.push({ task, done: false, dueDate });
    }
  }
  return { playbook: [...existing, ...fresh], added: fresh.length };
}
