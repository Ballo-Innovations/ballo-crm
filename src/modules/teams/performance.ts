// teams module - team performance (E18-02): a scorecard per person and a team's line, from
// their deals, logged activity and tasks. Pure, so the figures are unit-tested.

import { LOST_STAGE, WON_STAGE } from "@/modules/pipeline/types";

/** A deal is stale after more than this many days without activity (dashboards spec). */
export const STALE_DAYS = 14;
const DAY = 86_400_000;

export type PerfDeal = {
  ownerId: string;
  stage: string;
  amount: number;
  weightedValue: number;
  createdAt: Date;
  wonAt: Date | null;
  closeDate: Date;
  lastActivityAt: Date;
};

export type PerfInput = {
  people: { id: string; name: string }[];
  deals: PerfDeal[];
  activities: { createdById: string | null; occurredAt: Date }[];
  tasks: { ownerId: string; dueAt: Date; doneAt: Date | null }[];
  /** Each person's target for the period, in ngwee. */
  targets: ReadonlyMap<string, number>;
};

export type Scorecard = {
  /** Won value and deals whose win falls in the period. */
  won: number;
  wonCount: number;
  /** Lost deals whose close date falls in the period. */
  lostCount: number;
  target: number | null;
  /** Won over target; null without a target. */
  attainment: number | null;
  /** Won over won plus lost, in the period; null when nothing closed. */
  winRate: number | null;
  avgDeal: number | null;
  /** Days from a deal's creation to its win, averaged over the period's wins. */
  avgCycleDays: number | null;
  cycleDaysTotal: number;
  openCount: number;
  openWeighted: number;
  /** Open deals with no activity for more than STALE_DAYS. */
  stale: number;
  /** Activities this person logged in the last 30 days. */
  activities30: number;
  /** Their tasks past due and not done. */
  overdue: number;
};

export type PersonScorecard = Scorecard & { userId: string; name: string };

const inPeriod = (at: Date | null, p: { start: Date; end: Date }) =>
  !!at && at >= p.start && at < p.end;

function rates(s: Omit<Scorecard, "attainment" | "winRate" | "avgDeal" | "avgCycleDays">) {
  const closed = s.wonCount + s.lostCount;
  return {
    attainment: s.target ? s.won / s.target : null,
    winRate: closed ? s.wonCount / closed : null,
    avgDeal: s.wonCount ? Math.round(s.won / s.wonCount) : null,
    avgCycleDays: s.wonCount ? Math.round(s.cycleDaysTotal / s.wonCount) : null,
  };
}

/** One scorecard per person, in the order given. */
export function scorecards(
  input: PerfInput,
  period: { start: Date; end: Date },
  now: Date,
): PersonScorecard[] {
  const monthAgo = new Date(now.getTime() - 30 * DAY);
  const staleBefore = new Date(now.getTime() - STALE_DAYS * DAY);
  return input.people.map(({ id, name }) => {
    const deals = input.deals.filter((d) => d.ownerId === id);
    const won = deals.filter((d) => d.stage === WON_STAGE && inPeriod(d.wonAt, period));
    const lost = deals.filter((d) => d.stage === LOST_STAGE && inPeriod(d.closeDate, period));
    const open = deals.filter((d) => d.stage !== WON_STAGE && d.stage !== LOST_STAGE);
    const base = {
      won: won.reduce((n, d) => n + d.amount, 0),
      wonCount: won.length,
      lostCount: lost.length,
      target: input.targets.get(id) ?? null,
      cycleDaysTotal: won.reduce(
        (n, d) => n + Math.max(0, Math.round((d.wonAt!.getTime() - d.createdAt.getTime()) / DAY)),
        0,
      ),
      openCount: open.length,
      openWeighted: open.reduce((n, d) => n + d.weightedValue, 0),
      stale: open.filter((d) => d.lastActivityAt < staleBefore).length,
      activities30: input.activities.filter(
        (a) => a.createdById === id && a.occurredAt >= monthAgo && a.occurredAt <= now,
      ).length,
      overdue: input.tasks.filter((t) => t.ownerId === id && !t.doneAt && t.dueAt < now).length,
    };
    return { userId: id, name, ...base, ...rates(base) };
  });
}

/** A team's line: the people's figures added up, the rates worked out from the totals. */
export function rollUp(rows: readonly Scorecard[], target: number | null): Scorecard {
  const sum = (f: (r: Scorecard) => number) => rows.reduce((n, r) => n + f(r), 0);
  const base = {
    won: sum((r) => r.won),
    wonCount: sum((r) => r.wonCount),
    lostCount: sum((r) => r.lostCount),
    target,
    cycleDaysTotal: sum((r) => r.cycleDaysTotal),
    openCount: sum((r) => r.openCount),
    openWeighted: sum((r) => r.openWeighted),
    stale: sum((r) => r.stale),
    activities30: sum((r) => r.activities30),
    overdue: sum((r) => r.overdue),
  };
  return { ...base, ...rates(base) };
}

// ---------- What the Team page shows (page review) ----------

/** The Team page's figures, in the order of its columns. */
export const SCORE_COLUMNS = [
  "won",
  "target",
  "attained",
  "winRate",
  "avgDeal",
  "daysToWin",
  "open",
  "stale",
  "activity",
  "overdue",
] as const;
export type ScoreColumn = (typeof SCORE_COLUMNS)[number];

/** Whether a row has a figure in a column, rather than "-", 0 or no target. */
const HAS_FIGURE: Record<ScoreColumn, (c: Scorecard) => boolean> = {
  won: (c) => c.wonCount > 0,
  target: (c) => c.target !== null,
  attained: (c) => c.attainment !== null,
  winRate: (c) => c.winRate !== null,
  avgDeal: (c) => c.avgDeal !== null,
  daysToWin: (c) => c.avgCycleDays !== null,
  open: (c) => c.openCount > 0,
  stale: (c) => c.stale > 0,
  activity: (c) => c.activities30 > 0,
  overdue: (c) => c.overdue > 0,
};

/**
 * The columns worth showing: those with a figure in at least one row. A column that is empty
 * for everyone (nobody has a target, nobody logged activity) is left out, so the rest read.
 */
export function shownColumns(rows: readonly Scorecard[]): ScoreColumn[] {
  return SCORE_COLUMNS.filter((col) => rows.some(HAS_FIGURE[col]));
}

/** Who has the most stale deals (ties by name), and how many are stale in all; null if none. */
export function mostStale(
  people: readonly PersonScorecard[],
): { userId: string; name: string; stale: number; total: number } | null {
  const total = people.reduce((n, p) => n + p.stale, 0);
  if (!total) return null;
  const top = [...people].sort((a, b) => b.stale - a.stale || a.name.localeCompare(b.name))[0]!;
  return { userId: top.userId, name: top.name, stale: top.stale, total };
}

/** One line for the people without a target in the period, instead of a "No target" per row. */
export function targetsNote(people: readonly PersonScorecard[], period: string): string | null {
  const missing = people.filter((p) => p.target === null).length;
  if (!missing) return null;
  if (missing === people.length) return `Nobody has a target for ${period} yet.`;
  return `${missing} of ${people.length} people ${missing === 1 ? "has" : "have"} no target for ${period}.`;
}
