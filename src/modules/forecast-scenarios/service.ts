// forecast-scenarios module - the Forecast tab's scenario planner (design "Forecast C2"). Pure
// maths: win rate presets, slip, deals counted / left to chance / excluded, the projection
// against the quarter target, the fewest deals that would close the gap and the month buckets.
// Money is integer minor units; win rates are whole percentages, 0 to 100.

import { Grade } from "@prisma/client";

export const GRADES: readonly Grade[] = [Grade.PLATINUM, Grade.GOLD, Grade.SILVER, Grade.BRONZE];

export type Rates = Record<Grade, number>;

/**
 * The win rate a grade starts at when there is not enough history: the middle of the grade's
 * score band in the scoring spec (Platinum 75 and up, Gold 55 to 74, Silver 35 to 54, Bronze
 * under 35), read as a chance of winning.
 */
export const DEFAULT_RATE: Rates = {
  [Grade.PLATINUM]: 85,
  [Grade.GOLD]: 65,
  [Grade.SILVER]: 45,
  [Grade.BRONZE]: 20,
};

/** Fewer closed deals than this at a grade and its history is not used. */
export const HISTORY_MIN_DEALS = 5;

/** The chart shows this many months from the start of the quarter. */
export const MONTHS_SHOWN = 6;

export const MAX_SLIP_WEEKS = 8;

const WEEK = 7 * 24 * 60 * 60 * 1000;

export type PresetKey = "CAUTIOUS" | "EXPECTED" | "STRETCH";
export type Plan = PresetKey | "CUSTOM";

export const PLAN_LABEL: Record<Plan, string> = {
  CAUTIOUS: "Cautious",
  EXPECTED: "Expected",
  STRETCH: "Stretch",
  CUSTOM: "Custom",
};

/**
 * The presets: points added to each grade's historic win rate, and weeks every deal slips.
 * Expected is the history as it is.
 */
export const PRESET_RULES: Record<PresetKey, { offset: Rates; slipWeeks: number }> = {
  CAUTIOUS: {
    offset: { [Grade.PLATINUM]: -12, [Grade.GOLD]: -15, [Grade.SILVER]: -12, [Grade.BRONZE]: -7 },
    slipWeeks: 3,
  },
  EXPECTED: {
    offset: { [Grade.PLATINUM]: 0, [Grade.GOLD]: 0, [Grade.SILVER]: 0, [Grade.BRONZE]: 0 },
    slipWeeks: 0,
  },
  STRETCH: {
    offset: { [Grade.PLATINUM]: 13, [Grade.GOLD]: 15, [Grade.SILVER]: 15, [Grade.BRONZE]: 13 },
    slipWeeks: 0,
  },
};

export type GradeHistory = Partial<Record<Grade, { won: number; closed: number }>>;
export type BaseRate = { rate: number; fromHistory: boolean };

/** Each grade's starting win rate: its history when enough deals closed, else the default. */
export function baseRates(history: GradeHistory | null): Record<Grade, BaseRate> {
  const out = {} as Record<Grade, BaseRate>;
  for (const g of GRADES) {
    const h = history?.[g];
    out[g] =
      h && h.closed >= HISTORY_MIN_DEALS
        ? { rate: Math.round((h.won / h.closed) * 100), fromHistory: true }
        : { rate: DEFAULT_RATE[g], fromHistory: false };
  }
  return out;
}

export type Assumptions = { rates: Rates; slipWeeks: number };

const clampRate = (n: number) => Math.max(0, Math.min(100, Math.round(n)));

export function presetAssumptions(preset: PresetKey, history: Rates): Assumptions {
  const rule = PRESET_RULES[preset];
  const rates = {} as Rates;
  for (const g of GRADES) rates[g] = clampRate(history[g] + rule.offset[g]);
  return { rates, slipWeeks: rule.slipWeeks };
}

export function slippedClose(closeAt: number, slipWeeks: number): number {
  return closeAt + slipWeeks * WEEK;
}

export type DealMode = "count" | "chance" | "exclude";

/** An open deal in the plan; `closeAt` is its expected close date in epoch milliseconds. */
export type PlanDeal = {
  id: string;
  name: string;
  account: string;
  grade: Grade;
  stage: string;
  amount: number;
  closeAt: number;
};

export type ScenarioInput = {
  quarterStart: number;
  quarterEnd: number;
  /** The quarter's target, or null when none is set. */
  target: number | null;
  /** Deals already won, by close date. */
  won: { at: number; amount: number }[];
  deals: PlanDeal[];
  assumptions: Assumptions;
  /** Per deal id; a deal not named is left to chance. */
  modes: Record<string, DealMode>;
};

export type PlanRow = PlanDeal & {
  mode: DealMode;
  /** The close date after the slip. */
  closeAt: number;
  originalCloseAt: number;
  inQuarter: boolean;
  /** What the deal adds to the projection. */
  expected: number;
};

export type MonthBucket = { start: number; inQuarter: boolean; value: number };

export type ScenarioResult = {
  rows: PlanRow[];
  won: number;
  projected: number;
  /** Target minus projected, never below 0; null with no target. */
  gap: number | null;
  /** Projected minus target, never below 0; null with no target. */
  over: number | null;
  attainment: number | null;
  likely: number;
  possible: number;
  /** Open deals closing in the quarter after the slip. */
  inQuarter: number;
  closers: PlanRow[];
  unreachable: boolean;
  months: MonthBucket[];
  monthTarget: number | null;
};

const monthStart = (base: number, add: number) => {
  const d = new Date(base);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + add, 1);
};

const sum = <T>(xs: readonly T[], f: (x: T) => number) => xs.reduce((n, x) => n + f(x), 0);

/**
 * The fewest deals whose full value covers the gap: the largest first (no smaller set can cover
 * more), then the last one swapped for the smallest deal that still covers what is left.
 */
export function fewestDealsToCloseGap<T extends { id: string; amount: number }>(
  pool: readonly T[],
  gap: number,
): { deals: T[]; unreachable: boolean } {
  if (gap <= 0) return { deals: [], unreachable: false };
  const sorted = [...pool].sort((a, b) => b.amount - a.amount);
  const picked: T[] = [];
  let total = 0;
  for (const d of sorted) {
    if (total >= gap) break;
    picked.push(d);
    total += d.amount;
  }
  if (total < gap) return { deals: [], unreachable: true };
  const last = picked[picked.length - 1]!;
  const need = gap - (total - last.amount);
  const used = new Set(picked.slice(0, -1).map((d) => d.id));
  const smaller = sorted
    .filter((d) => !used.has(d.id) && d.amount >= need)
    .sort((a, b) => a.amount - b.amount)[0];
  if (smaller) picked[picked.length - 1] = smaller;
  return { deals: picked, unreachable: false };
}

export function projectScenario(input: ScenarioInput): ScenarioResult {
  const { quarterStart, quarterEnd, target, assumptions } = input;
  const inQ = (t: number) => t >= quarterStart && t < quarterEnd;
  const rows: PlanRow[] = input.deals.map((d) => {
    const mode = input.modes[d.id] ?? "chance";
    const closeAt = slippedClose(d.closeAt, assumptions.slipWeeks);
    const expected =
      mode === "count"
        ? d.amount
        : mode === "exclude"
          ? 0
          : Math.round((d.amount * assumptions.rates[d.grade]) / 100);
    return { ...d, mode, closeAt, originalCloseAt: d.closeAt, inQuarter: inQ(closeAt), expected };
  });
  const quarterRows = rows.filter((r) => r.inQuarter);
  const won = sum(
    input.won.filter((w) => inQ(w.at)),
    (w) => w.amount,
  );
  const projected = won + sum(quarterRows, (r) => r.expected);
  const gap = target === null ? null : Math.max(0, target - projected);
  const over = target === null ? null : Math.max(0, projected - target);
  const likely = sum(
    quarterRows.filter((r) => r.grade === Grade.GOLD || r.grade === Grade.PLATINUM),
    (r) => r.expected,
  );
  const possible = sum(
    quarterRows.filter((r) => r.mode !== "exclude"),
    (r) => r.amount,
  );
  const close =
    gap === null
      ? { deals: [], unreachable: false }
      : fewestDealsToCloseGap(
          quarterRows.filter((r) => r.mode === "chance"),
          gap,
        );
  const months: MonthBucket[] = Array.from({ length: MONTHS_SHOWN }, (_, k) => {
    const start = monthStart(quarterStart, k);
    const end = monthStart(quarterStart, k + 1);
    const at = (t: number) => t >= start && t < end;
    return {
      start,
      inQuarter: inQ(start),
      value:
        sum(
          input.won.filter((w) => at(w.at)),
          (w) => w.amount,
        ) +
        sum(
          rows.filter((r) => at(r.closeAt)),
          (r) => r.expected,
        ),
    };
  });
  return {
    rows,
    won,
    projected,
    gap,
    over,
    attainment: target ? projected / target : null,
    likely,
    possible,
    inQuarter: quarterRows.length,
    closers: close.deals,
    unreachable: close.unreachable,
    months,
    monthTarget: target === null ? null : Math.round(target / 3),
  };
}

const list = (names: readonly string[]) =>
  names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;

/** Brutus's one-line read of the scenario, built from the numbers only. */
export function scenarioSentence(
  s: {
    preset: string;
    projected: number;
    gap: number | null;
    over: number | null;
    unreachable: boolean;
    closers: readonly string[];
  },
  money: (n: number) => string,
): string {
  const head = `On the ${s.preset} plan you land ${money(s.projected)}`;
  if (s.gap === null) return `${head}. No target is set for this quarter.`;
  if (s.gap <= 0) return `${head}, ${money(s.over ?? 0)} over target.`;
  if (s.unreachable || !s.closers.length)
    return `${head}, ${money(s.gap)} short; even winning every open deal does not close it.`;
  return `${head}, ${money(s.gap)} short; winning ${list(s.closers)} closes it.`;
}
