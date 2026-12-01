// dashboards module - VSI, forecast, charts.
// Owner: Dev B | Epic: E6 (docs/04-delivery/03-tickets.csv)
//
// Pure business logic - no DB access, no I/O. Unit tests live next to this file
// (`service.test.ts`). Definitions: docs/01-product/03-vsi-and-dashboards-spec.md.

import type { Grade, Stage } from "@prisma/client";

import type { ExecutiveKpis, ForecastDeal, ForecastMonth, Quarter } from "./types";

export type { ForecastDeal } from "./types";

// ---------- Executive dashboard (E6-01) ----------

const DAY_MS = 86_400_000;
const OPEN_STAGES: readonly Stage[] = ["QUALIFY", "DISCOVER", "PROPOSE", "NEGOTIATE"];
/** "Commit" is the weighted value of open deals at these grades (forecast definitions). */
export const COMMIT_GRADES: readonly Grade[] = ["GOLD", "PLATINUM"];
/** Win rate and deal cycle look at the last 12 months. */
export const TRAILING_MONTHS = 12;
/** The forecast chart shows this many months before and after the current one. */
export const FORECAST_RANGE = { back: 5, ahead: 6 } as const;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const isOpen = (d: ForecastDeal) => OPEN_STAGES.includes(d.stage);
const isCommit = (d: ForecastDeal) => isOpen(d) && COMMIT_GRADES.includes(d.grade);
const sum = <T>(xs: readonly T[], f: (x: T) => number) => xs.reduce((n, x) => n + f(x), 0);
const monthKey = (d: Date) =>
  `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;

/** The calendar quarter a moment falls in: [from, to), with a label like "Q4 2026". */
export function quarterOf(now: Date): Quarter {
  const q = Math.floor(now.getUTCMonth() / 3);
  const year = now.getUTCFullYear();
  return {
    from: new Date(Date.UTC(year, q * 3, 1)),
    to: new Date(Date.UTC(year, q * 3 + 3, 1)),
    label: `Q${q + 1} ${year}`,
  };
}

/**
 * The KPI strip: total ARR, weighted pipeline, this quarter's forecast (commit and best case),
 * win rate and average deal cycle. A deal belongs to the period of its close date.
 */
export function executiveKpis(
  input: { arr: number; deals: readonly ForecastDeal[] },
  now: Date,
): ExecutiveKpis {
  const open = input.deals.filter(isOpen);
  const quarter = quarterOf(now);
  const inQuarter = open.filter((d) => d.closeDate >= quarter.from && d.closeDate < quarter.to);

  const since = new Date(now);
  since.setUTCMonth(since.getUTCMonth() - TRAILING_MONTHS);
  const recent = input.deals.filter((d) => d.closeDate >= since && d.closeDate <= now);
  const won = recent.filter((d) => d.stage === "CLOSED_WON");
  const lost = recent.filter((d) => d.stage === "CLOSED_LOST");
  const cycles = won.flatMap((d) => {
    const days = d.wonAt ? (d.wonAt.getTime() - d.createdAt.getTime()) / DAY_MS : -1;
    return days >= 0 ? [days] : [];
  });

  return {
    arr: input.arr,
    weightedPipeline: sum(open, (d) => d.weightedValue),
    openDeals: open.length,
    quarter: {
      label: quarter.label,
      commit: sum(inQuarter.filter(isCommit), (d) => d.weightedValue),
      best: sum(inQuarter, (d) => d.weightedValue),
    },
    winRate: won.length + lost.length ? won.length / (won.length + lost.length) : null,
    closedLast12Months: { won: won.length, lost: lost.length },
    avgCycleDays: cycles.length ? sum(cycles, (c) => c) / cycles.length : null,
  };
}

/**
 * The forecast chart's rows: one per month around the current one, each with Closed (amount of
 * won deals), Commit (weighted value of open Gold and Platinum deals) and Best case (weighted
 * value of all open deals). Commit is a subset of Best case, so it can never be above it.
 */
export function forecastByMonth(
  deals: readonly ForecastDeal[],
  now: Date,
  range: { back: number; ahead: number } = FORECAST_RANGE,
): ForecastMonth[] {
  const rows: ForecastMonth[] = [];
  for (let offset = -range.back; offset <= range.ahead; offset++) {
    const first = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 1));
    const month = MONTHS[first.getUTCMonth()]!;
    rows.push({
      key: monthKey(first),
      // A year is shown where the year changes, so "Jan" is never ambiguous.
      label:
        first.getUTCMonth() === 0 && offset !== -range.back
          ? `${month} ${String(first.getUTCFullYear()).slice(2)}`
          : month,
      current: offset === 0,
      closed: 0,
      commit: 0,
      best: 0,
    });
  }
  const byKey = new Map(rows.map((r) => [r.key, r]));
  for (const d of deals) {
    const row = byKey.get(monthKey(d.closeDate));
    if (!row) continue;
    if (d.stage === "CLOSED_WON") row.closed += d.amount;
    if (isOpen(d)) row.best += d.weightedValue;
    if (isCommit(d)) row.commit += d.weightedValue;
  }
  return rows;
}

/** "50%", or a dash when there is no rate. */
export function formatRate(rate: number | null): string {
  return rate === null ? "-" : `${Math.round(rate * 100)}%`;
}

/** "45 days", or a dash when there is no cycle. */
export function formatCycle(days: number | null): string {
  if (days === null) return "-";
  const n = Math.round(days);
  return `${n} ${n === 1 ? "day" : "days"}`;
}
