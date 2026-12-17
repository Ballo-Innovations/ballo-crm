// calibration module - does the score match what was won and lost? (E16-07). Pure maths over
// closed deals: win rate by grade and by score band beside the probability the score implied,
// and win rate with and without each recorded factor. It suggests nothing and changes no
// weight; it is the evidence for a change to the scoring spec, made by PR.

import type { Grade } from "@prisma/client";

/** Fewer closed deals than this in a row and the row is "too few to judge". */
export const MIN_DEALS = 20;

/** Score bands, 20 points wide; the last includes 100. */
export const SCORE_BANDS: readonly { label: string; min: number; max: number }[] = [
  { label: "0 to 19", min: 0, max: 19 },
  { label: "20 to 39", min: 20, max: 39 },
  { label: "40 to 59", min: 40, max: 59 },
  { label: "60 to 79", min: 60, max: 79 },
  { label: "80 to 100", min: 80, max: 100 },
];

export const GRADE_ORDER: readonly Grade[] = ["PLATINUM", "GOLD", "SILVER", "BRONZE"];

export const GRADE_NAME: Record<Grade, string> = {
  PLATINUM: "Platinum",
  GOLD: "Gold",
  SILVER: "Silver",
  BRONZE: "Bronze",
};

/**
 * The factors a closed deal keeps on its record, as yes or no. Engagement, recency and account
 * health change after a deal closes, so they cannot be judged from the record and are left out.
 */
export const FACTORS = [
  { key: "budget", label: "Budget confirmed" },
  { key: "competitor", label: "Competitor named" },
  { key: "committee", label: "Full buying committee" },
] as const;
export type FactorKey = (typeof FACTORS)[number]["key"];

export type ScorePoint = { score: number; grade: Grade; at: Date };

/**
 * The score a deal had when it closed: the last one stored before the close, since closing
 * itself is rescored at the closed stage. A deal scored only after it closed (imported or
 * seeded closed) has its first stored score; without a known close time, the latest one.
 */
export function scoreAtClose(
  history: readonly ScorePoint[],
  closedAt: Date | null,
): ScorePoint | null {
  const sorted = [...history].sort((a, b) => a.at.getTime() - b.at.getTime());
  if (!closedAt) return sorted.at(-1) ?? null;
  const before = sorted.filter((h) => h.at.getTime() < closedAt.getTime());
  return before.at(-1) ?? sorted[0] ?? null;
}

export type ClosedDeal = {
  won: boolean;
  score: number;
  grade: Grade;
  factors: Record<FactorKey, boolean>;
};

export type CalibrationRow = {
  label: string;
  closed: number;
  won: number;
  /** Won over closed, or null when nothing closed. */
  winRate: number | null;
  /** The mean score over 100: the win chance the score implied. Null with nothing closed. */
  implied: number | null;
  tooFew: boolean;
};

function row(label: string, deals: readonly ClosedDeal[]): CalibrationRow {
  const won = deals.filter((d) => d.won).length;
  const closed = deals.length;
  return {
    label,
    closed,
    won,
    winRate: closed ? won / closed : null,
    implied: closed ? deals.reduce((s, d) => s + d.score, 0) / closed / 100 : null,
    tooFew: closed < MIN_DEALS,
  };
}

export function bandOf(score: number): string {
  const s = Math.max(0, Math.min(100, Math.round(score)));
  return SCORE_BANDS.find((b) => s >= b.min && s <= b.max)!.label;
}

export function byGrade(deals: readonly ClosedDeal[]): CalibrationRow[] {
  return GRADE_ORDER.map((g) =>
    row(
      GRADE_NAME[g],
      deals.filter((d) => d.grade === g),
    ),
  );
}

export function byBand(deals: readonly ClosedDeal[]): CalibrationRow[] {
  return [...SCORE_BANDS].reverse().map((b) =>
    row(
      b.label,
      deals.filter((d) => bandOf(d.score) === b.label),
    ),
  );
}

export type FactorRow = {
  key: FactorKey;
  label: string;
  with: CalibrationRow;
  without: CalibrationRow;
};

export function byFactor(deals: readonly ClosedDeal[]): FactorRow[] {
  return FACTORS.map((f) => ({
    key: f.key,
    label: f.label,
    with: row(
      "With",
      deals.filter((d) => d.factors[f.key]),
    ),
    without: row(
      "Without",
      deals.filter((d) => !d.factors[f.key]),
    ),
  }));
}

/**
 * Page review: only the factors the organisation scores. A factor its pack leaves out, or one
 * fed by a feature it switched off (competitors, buying committee), has no row in the report.
 */
export function scoredFactors(rows: readonly FactorRow[], off: readonly string[]): FactorRow[] {
  return rows.filter((r) => !off.includes(r.key));
}

/** "42%", or a dash when there is nothing to show. */
export function pct(v: number | null): string {
  return v === null ? "-" : `${Math.round(v * 100)}%`;
}
