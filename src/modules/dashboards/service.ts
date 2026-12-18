// dashboards module - VSI, forecast, charts.
// Owner: Dev B | Epic: E6 (docs/04-delivery/03-tickets.csv)
//
// Pure business logic - no DB access, no I/O. Unit tests live next to this file
// (`service.test.ts`). Definitions: docs/01-product/03-vsi-and-dashboards-spec.md.

import type { Grade } from "@prisma/client";

import {
  buildBoard,
  DEFAULT_STAGE_CONFIG,
  isOpenStage,
  openStages,
  pickPipeline,
  pipelineOfStage,
  stageName,
  stagesOfPipeline,
} from "@/modules/pipeline/service";
import {
  DEFAULT_PIPELINES,
  LOST_STAGE,
  MAIN_PIPELINE,
  type PipelineDef,
  type StageConfig,
  type StageKey,
  WON_STAGE,
} from "@/modules/pipeline/types";
import { word } from "@/modules/industry/service";
import type { Vocabulary } from "@/modules/industry/types";
import { sectorKeyFromSlug, sectorSlug } from "@/modules/sectors/service";
import { DEFAULT_SECTOR_KEYS, type SectorKey, type SectorOption } from "@/modules/sectors/types";

import type {
  ExecutiveKpis,
  ForecastDeal,
  ForecastMonth,
  MixSlice,
  QuarterAttainment,
  Quarter,
  SalesDashboard,
  SalesDeal,
  TopAccount,
  TourWinRates,
  TrendPoint,
  VsiAccount,
  VsiRow,
  VsiSubscription,
  WinRate,
} from "./types";

export type { ForecastDeal, SalesDeal, VsiAccount } from "./types";

// ---------- Executive dashboard (E6-01) ----------

const DAY_MS = 86_400_000;

/** "Commit" is the weighted value of open deals at these grades (forecast definitions). */
export const COMMIT_GRADES: readonly Grade[] = ["GOLD", "PLATINUM"];
/** Win rate and deal cycle look at the last 12 months. */
export const TRAILING_MONTHS = 12;
/** The forecast chart shows this many months before and after the current one. */
export const FORECAST_RANGE = { back: 5, ahead: 6 } as const;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const isOpen = (d: { stage: StageKey }) => isOpenStage(d.stage);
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
  const won = recent.filter((d) => d.stage === WON_STAGE);
  const lost = recent.filter((d) => d.stage === LOST_STAGE);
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
    if (d.stage === WON_STAGE) row.closed += d.amount;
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

// ---------- Vertical Sales Index (E6-02) ----------

/**
 * Annual recurring revenue on a date. Today: subscriptions that are active and have started.
 * A past date: what was running then, including subscriptions that have since ended (their
 * end date says when).
 */
export function arrAsOf(subs: readonly VsiSubscription[], at: Date, now: Date): number {
  const today = at.getTime() >= now.getTime();
  return sum(
    subs.filter((s) =>
      s.startDate > at ? false : today ? s.active : s.endDate ? s.endDate > at : s.active,
    ),
    (s) => s.annualValue,
  );
}

const growth = (now: number, before: number) => (before > 0 ? (now - before) / before : null);
const byName = (a: { name: string; sector: SectorKey }, b: { name: string; sector: SectorKey }) =>
  a.name.localeCompare(b.name, "en", { sensitivity: "base" }) || a.sector.localeCompare(b.sector);

/**
 * The index: one row per sector, ranked by ARR (ties go to the bigger pipeline, then the
 * sector name), with growth against the start of the quarter and against a year ago, the rank
 * movement since last quarter, weighted pipeline and penetration.
 *
 * The rows are the organisation's own sectors (E12-15): those in use, plus an archived one that
 * still has accounts, so no revenue drops out of the index when a sector is retired.
 */
export function buildVsi(
  input: {
    sectors: readonly SectorOption[];
    accounts: readonly VsiAccount[];
    deals: readonly { sector: SectorKey; stage: StageKey; weightedValue: number }[];
  },
  now: Date,
): VsiRow[] {
  const quarterStart = quarterOf(now).from;
  const yearAgo = new Date(now);
  yearAgo.setUTCFullYear(yearAgo.getUTCFullYear() - 1);

  const held = new Set(input.accounts.map((a) => a.sector));
  const sectors = input.sectors.filter((s) => !s.archived || held.has(s.key));
  const base = sectors.map(({ key: sector, name }) => {
    const mine = input.accounts.filter((a) => a.sector === sector);
    const subs = mine.flatMap((a) => a.subscriptions);
    const customers = mine.filter((a) => arrAsOf(a.subscriptions, now, now) > 0).length;
    return {
      sector,
      name,
      arr: arrAsOf(subs, now, now),
      prior: arrAsOf(subs, quarterStart, now),
      lastYear: arrAsOf(subs, yearAgo, now),
      pipeline: sum(
        input.deals.filter((d) => d.sector === sector && isOpen(d)),
        (d) => d.weightedValue,
      ),
      accounts: mine.length,
      customers,
    };
  });

  const byArr = [...base].sort((a, b) => b.arr - a.arr || b.pipeline - a.pipeline || byName(a, b));
  // Last quarter's ranking only has the sectors that had revenue then.
  const priorOrder = base
    .filter((r) => r.prior > 0)
    .sort((a, b) => b.prior - a.prior || byName(a, b))
    .map((r) => r.sector);

  return byArr.map((r, i) => {
    const rank = i + 1;
    const priorIndex = priorOrder.indexOf(r.sector);
    const priorRank = priorIndex >= 0 ? priorIndex + 1 : null;
    return {
      sector: r.sector,
      name: r.name,
      rank,
      priorRank,
      movement: priorRank === null ? null : priorRank - rank,
      arr: r.arr,
      growthQoQ: growth(r.arr, r.prior),
      growthYoY: growth(r.arr, r.lastYear),
      pipeline: r.pipeline,
      accounts: r.accounts,
      customers: r.customers,
      penetration: r.accounts ? r.customers / r.accounts : null,
    };
  });
}

/** "+50%", "-75%", "0%", or "New" when there was nothing to grow from. */
export function formatGrowth(g: number | null): string {
  if (g === null) return "New";
  const pct = Math.round(g * 100);
  return pct > 0 ? `+${pct}%` : `${pct}%`;
}

// ---------- Sector drilldown (E6-03) ----------

/** How many months the ARR trend shows. */
export const TREND_MONTHS = 12;

/**
 * ARR over the last `months` months: each past point is the ARR at the end of that month, the
 * last point is the ARR now.
 */
export function arrTrend(
  subs: readonly VsiSubscription[],
  now: Date,
  months: number = TREND_MONTHS,
): TrendPoint[] {
  const points: TrendPoint[] = [];
  for (let back = months - 1; back >= 0; back--) {
    const first = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1));
    const monthEnd = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 1) - 1);
    const month = MONTHS[first.getUTCMonth()]!;
    points.push({
      key: monthKey(first),
      label:
        first.getUTCMonth() === 0 && back !== months - 1
          ? `${month} ${String(first.getUTCFullYear()).slice(2)}`
          : month,
      current: back === 0,
      arr: arrAsOf(subs, back === 0 ? now : monthEnd, now),
    });
  }
  return points;
}

/** Active recurring revenue by product, biggest first, each with its share of the total. */
export function productMix(
  subs: readonly (VsiSubscription & { productCode: string })[],
  names: ReadonlyMap<string, string>,
  now: Date,
): MixSlice[] {
  const byCode = new Map<string, number>();
  for (const s of subs) {
    const value = arrAsOf([s], now, now);
    if (value > 0) byCode.set(s.productCode, (byCode.get(s.productCode) ?? 0) + value);
  }
  const total = sum([...byCode.values()], (v) => v);
  return [...byCode]
    .map(([code, arr]) => ({ code, name: names.get(code) ?? code, arr, share: arr / total }))
    .sort((a, b) => b.arr - a.arr || a.code.localeCompare(b.code));
}

/** "EDUCATION_HEALTH" -> "education-health", for /forecast/vsi/[sector]. */
export { sectorSlug };

/**
 * The sector a URL segment names, among the organisation's own sectors (`keys`), or null. Links
 * carry the sector's key, never a database id, so they survive a rename (E12-15).
 */
export function parseSector(
  slug: string,
  keys: readonly SectorKey[] = DEFAULT_SECTOR_KEYS,
): SectorKey | null {
  const wanted = sectorKeyFromSlug(slug);
  return wanted && keys.includes(wanted) ? wanted : null;
}

// ---------- Top accounts and tour conversion (E6-04) ----------

/** How many accounts the dashboard's top list shows. */
export const TOP_ACCOUNTS = 10;

/**
 * The accounts with the most annual recurring revenue, each with the open deal of the biggest
 * amount (for its grade badge). Accounts with no recurring revenue are not on the list.
 */
export function topAccountsByArr(
  accounts: readonly {
    id: string;
    name: string;
    sector: SectorKey;
    subscriptions: readonly VsiSubscription[];
    deals: readonly {
      id: string;
      name: string;
      amount: number;
      stage: StageKey;
      grade: Grade;
      score: number;
    }[];
  }[],
  now: Date,
  limit: number = TOP_ACCOUNTS,
): TopAccount[] {
  return accounts
    .map((a) => ({ a, arr: arrAsOf(a.subscriptions, now, now) }))
    .filter((x) => x.arr > 0)
    .sort((x, y) => y.arr - x.arr || x.a.name.localeCompare(y.a.name))
    .slice(0, limit)
    .map(({ a, arr }, i) => {
      const big = a.deals
        .filter(isOpen)
        .sort((x, y) => y.amount - x.amount || x.name.localeCompare(y.name))[0];
      return {
        rank: i + 1,
        id: a.id,
        name: a.name,
        sector: a.sector,
        arr,
        biggestDeal: big
          ? { id: big.id, name: big.name, grade: big.grade, score: big.score, amount: big.amount }
          : null,
      };
    });
}

function winRate(deals: readonly { stage: StageKey }[]): WinRate {
  const won = deals.filter((d) => d.stage === WON_STAGE).length;
  const lost = deals.filter((d) => d.stage === LOST_STAGE).length;
  return { won, lost, rate: won + lost ? won / (won + lost) : null };
}

/**
 * Win rate (won / closed, by count) of deals on accounts that attended a data-centre tour
 * against deals on accounts that did not, and how many times higher the first is.
 */
export function tourWinRates(
  deals: readonly { accountId: string; stage: StageKey }[],
  touredAccountIds: ReadonlySet<string>,
): TourWinRates {
  const withTour = winRate(deals.filter((d) => touredAccountIds.has(d.accountId)));
  const withoutTour = winRate(deals.filter((d) => !touredAccountIds.has(d.accountId)));
  const multiple =
    withTour.rate !== null && withoutTour.rate
      ? Math.round((withTour.rate / withoutTour.rate) * 10) / 10
      : null;
  return { withTour, withoutTour, multiple };
}

// ---------- Sales dashboard (E6-05) ----------

/** A deal is stale after more than this many days without activity (dashboards spec). */
export const STALE_AFTER_DAYS = 14;
const STALE_SHOWN = 8;

const GRADE_ORDER: readonly Grade[] = ["PLATINUM", "GOLD", "SILVER", "BRONZE"];

/**
 * The funnel's steps (dashboards spec): the organisation's open stages in order, then won.
 * Lost is not a step.
 */
export function funnelSteps(config: StageConfig): { step: StageKey; label: string }[] {
  return [
    ...openStages(config).map((s) => ({ step: s.stage, label: s.name })),
    { step: WON_STAGE, label: stageName(config, WON_STAGE) },
  ];
}

/** A deal's pipeline: its own, or the main one. */
const pipelineOf = (d: Pick<SalesDeal, "pipelineKey">) => d.pipelineKey ?? MAIN_PIPELINE;
/** Only a pipeline other than the main one is named on a line, so a one-pipeline view is as it was. */
const named = (key: string) => (key === MAIN_PIPELINE ? {} : { pipeline: key });

/**
 * Everything on the sales dashboard, from the deals a user may see.
 *
 * Stage totals come from the kanban's own `buildBoard`, so the two screens cannot disagree.
 * The funnel counts the deals that reached each step: a deal's current stage and every stage
 * before it, in the organisation's order. Nothing records how far a lost deal got, so lost
 * deals count at the first step only. Page review (E22-05): only the pipelines with deals in
 * view show, each with its own stages and its own funnel, so no stage of another pipeline sits
 * at K0.
 */
export function buildSalesDashboard(
  deals: readonly SalesDeal[],
  now: Date,
  stageConfig: StageConfig = DEFAULT_STAGE_CONFIG,
  pipelines: readonly PipelineDef[] = DEFAULT_PIPELINES,
): SalesDashboard {
  const open = deals.filter(isOpen);
  const used = new Set(deals.map(pipelineOf));
  const inView = pipelines.filter((p) => used.has(p.key));
  const shown = inView.length ? inView : [pickPipeline(pipelines, MAIN_PIPELINE)];
  const keys = new Set(shown.map((p) => p.key));
  const stages = buildBoard(
    deals.map((d) => ({ ...d })),
    stageConfig,
  ).flatMap((c) => {
    const pipeline = pipelineOfStage(stageConfig, c.stage) ?? MAIN_PIPELINE;
    if (!keys.has(pipeline)) return [];
    return [
      { stage: c.stage, count: c.count, total: c.total, weighted: c.weighted, ...named(pipeline) },
    ];
  });

  const funnel = shown.flatMap((p) => {
    const own = deals.filter((d) => pipelineOf(d) === p.key);
    const steps = funnelSteps(stagesOfPipeline(stageConfig, p.key, p));
    const reached = steps.map((_, i) =>
      i === 0
        ? own.length
        : own.filter((d) => steps.findIndex((f) => f.step === d.stage) >= i).length,
    );
    return steps.map((f, i) => ({
      ...f,
      ...named(p.key),
      count: reached[i]!,
      fromPrevious: i > 0 && reached[i - 1]! > 0 ? reached[i]! / reached[i - 1]! : null,
    }));
  });

  const quiet = open
    .map((d) => ({
      d,
      days: Math.floor((now.getTime() - d.lastActivityAt.getTime()) / DAY_MS),
    }))
    .filter((x) => x.days > STALE_AFTER_DAYS)
    .sort((a, b) => b.days - a.days || b.d.amount - a.d.amount);

  const owners = new Map<string, SalesDeal[]>();
  for (const d of deals) owners.set(d.ownerId, [...(owners.get(d.ownerId) ?? []), d]);

  return {
    pipelines: shown.map((p) => ({ key: p.key, name: p.name })),
    stages,
    open: {
      count: open.length,
      total: sum(open, (d) => d.amount),
      weighted: sum(stages, (s) => s.weighted),
    },
    funnel,
    stale: quiet.slice(0, STALE_SHOWN).map(({ d, days }) => ({
      id: d.id,
      name: d.name,
      account: d.account,
      owner: d.owner,
      stage: d.stage,
      amount: d.amount,
      daysQuiet: days,
    })),
    staleCount: quiet.length,
    grades: GRADE_ORDER.map((grade) => {
      const count = open.filter((d) => d.grade === grade).length;
      return { grade, count, share: open.length ? count / open.length : 0 };
    }),
    leaderboard: [...owners]
      .map(([ownerId, mine]) => {
        const won = mine.filter((d) => d.stage === WON_STAGE);
        const lost = mine.filter((d) => d.stage === LOST_STAGE);
        const mineOpen = mine.filter(isOpen);
        return {
          ownerId,
          owner: mine[0]!.owner,
          won: sum(won, (d) => d.amount),
          wonCount: won.length,
          openCount: mineOpen.length,
          weightedPipeline: sum(mineOpen, (d) => d.weightedValue),
          winRate: won.length + lost.length ? won.length / (won.length + lost.length) : null,
        };
      })
      .sort(
        (a, b) =>
          b.won - a.won ||
          b.weightedPipeline - a.weightedPipeline ||
          a.owner.localeCompare(b.owner),
      )
      .map((r, i) => ({ rank: i + 1, ...r })),
  };
}

// ---------- Sales tab briefing (Sales A) ----------

export type SalesBriefingInput = {
  /** The stale deals the dashboard lists, quietest first. */
  stale: SalesDashboard["stale"];
  /** Every stale deal, listed or not. */
  staleCount: number;
  /** Stage key to the organisation's name for it. */
  labels: Record<StageKey, string>;
  /** The organisation's compact money formatter. */
  money: (minor: number) => string;
  /** This quarter's won value against the summed rep targets; null target means none is set. */
  quarter: { label: string; closed: number; target: number | null } | null;
};

export type SalesBriefing = {
  headline: string;
  detail: string;
  ring?: { value: number; label: string; caption: string; aria: string };
};

const COUNT_WORDS = [
  "Zero",
  "One",
  "Two",
  "Three",
  "Four",
  "Five",
  "Six",
  "Seven",
  "Eight",
  "Nine",
  "Ten",
];
const countWord = (n: number) => COUNT_WORDS[n] ?? String(n);
const possessive = (name: string) => (name.endsWith("s") ? `${name}'` : `${name}'s`);

/**
 * The Brutus card on the Sales tab: one template sentence about the deals that have gone quiet,
 * built only from the dashboard's own figures, so it never states a number or a name that is not
 * in the data. The ring is this quarter's won value against target, when a target is set.
 */
export function salesBriefing(input: SalesBriefingInput): SalesBriefing {
  const { stale, staleCount, labels, money, quarter } = input;
  const ring =
    quarter && quarter.target !== null && quarter.target > 0
      ? (() => {
          const value = quarter.closed / quarter.target!;
          const pct = `${Math.round(value * 100)}%`;
          return {
            value,
            label: pct,
            caption: "of target",
            aria: `${money(quarter.closed)} won in ${quarter.label}, ${pct} of the ${money(quarter.target!)} target`,
          };
        })()
      : undefined;

  if (staleCount === 0 || stale.length === 0) {
    return {
      headline: "No open deal has gone quiet.",
      detail: `Every open deal had activity in the last ${STALE_AFTER_DAYS} days.`,
      ...(ring && { ring }),
    };
  }

  let headline: string;
  if (staleCount === 1) {
    headline = `One deal has gone quiet, in ${labels[stale[0]!.stage] ?? stale[0]!.stage}.`;
  } else {
    headline = `${countWord(staleCount)} deals have gone quiet`;
    // Only when every stale deal is listed can we say where most of them sit.
    if (stale.length === staleCount) {
      const byStage = new Map<StageKey, number>();
      for (const d of stale) byStage.set(d.stage, (byStage.get(d.stage) ?? 0) + 1);
      const [stage, n] = [...byStage].sort((a, b) => b[1] - a[1])[0]!;
      const tie = [...byStage.values()].filter((v) => v === n).length > 1;
      if (n > 1 && !tie) {
        headline += ` and ${countWord(n).toLowerCase()} of them are in ${labels[stage] ?? stage}`;
      }
    }
    headline += ".";
  }

  const named = stale.slice(0, 2);
  // A deal named after its account ("Zambezi Pharmacies - COLO") already says whose it is.
  const dealLabel = (d: { account: string; name: string }) =>
    d.name.toLowerCase().startsWith(d.account.toLowerCase())
      ? d.name
      : `${possessive(d.account)} ${d.name}`;
  const what = named.map(dealLabel).join(" and ");
  const detail =
    named.length === 1
      ? `${what} is worth ${money(named[0]!.amount)}; nobody has touched it for ${named[0]!.daysQuiet} days.`
      : `${what} are worth ${money(sum(named, (d) => d.amount))} together; nobody has touched them for ${Math.min(...named.map((d) => d.daysQuiet))} days or more.`;
  return { headline, detail, ...(ring && { ring }) };
}

/** This quarter's won value across reps, and the sum of the targets that are set. */
export function quarterTotals(byOwner: Record<string, QuarterAttainment> | undefined): {
  closed: number;
  target: number | null;
} {
  let closed = 0;
  let target: number | null = null;
  for (const q of Object.values(byOwner ?? {})) {
    closed += q.closed;
    if (q.target !== null) target = (target ?? 0) + q.target;
  }
  return { closed, target };
}

/**
 * The share of deals entering the funnel that were won: its last step over its first, added up
 * over the pipelines in view (each pipeline's run of steps starts with its entry and ends in won).
 */
export function leadToWon(funnel: SalesDashboard["funnel"]): {
  won: number;
  entered: number;
  rate: number | null;
} {
  const run = (i: number) => funnel[i]?.pipeline ?? MAIN_PIPELINE;
  let entered = 0;
  let won = 0;
  funnel.forEach((f, i) => {
    if (i === 0 || run(i - 1) !== run(i)) entered += f.count;
    if (i === funnel.length - 1 || run(i + 1) !== run(i)) won += f.count;
  });
  return { won, entered, rate: entered > 0 ? won / entered : null };
}

/**
 * The labels of the Sales tab's key figures in the organisation's words (page review): "Lead to
 * won, 11 of 120 opportunities" for B2B, "Enquiry to won, 11 of 120 admissions" for a school.
 */
export function salesKpiLabels(
  v: Vocabulary,
  figures: { open: number; won: number; entered: number; staleDays: number },
): { open: string; conversion: string; stale: string } {
  const deals = (n: number) => word(v, "deal", { plural: n !== 1, lower: true });
  return {
    open: `Open pipeline, ${figures.open} open ${deals(figures.open)}`,
    conversion: `${word(v, "lead")} to won, ${figures.won} of ${figures.entered} ${deals(figures.entered)}`,
    stale: `Stale ${word(v, "deal", { plural: true, lower: true })}, no activity for ${figures.staleDays}+ days`,
  };
}

export type QuarterLeader = SalesDashboard["leaderboard"][number] & {
  /** Won this quarter; the leaderboard ranks on it. */
  quarterWon: number;
  target: number | null;
  /** Won this quarter over the target, null without a target. */
  attainment: number | null;
  /** 0 to 1 for the row's bar: progress to target, or against the top rep without targets. */
  bar: number;
};

/**
 * The Sales tab's leaderboard: reps ranked by value won this quarter, then by value won over
 * all time, then by weighted pipeline. Each bar shows progress to the rep's quarter target;
 * when no rep has a target, bars compare reps with the quarter's top seller instead.
 */
export function quarterLeaderboard(
  rows: SalesDashboard["leaderboard"],
  byOwner: Record<string, QuarterAttainment> | undefined,
): { leaders: QuarterLeader[]; anyTarget: boolean } {
  const anyTarget = Object.values(byOwner ?? {}).some((q) => q.target !== null);
  const withQuarter = rows.map((r) => {
    const q = byOwner?.[r.ownerId];
    return {
      ...r,
      quarterWon: q?.closed ?? 0,
      target: q?.target ?? null,
      attainment: q?.attainment ?? null,
    };
  });
  withQuarter.sort(
    (a, b) =>
      b.quarterWon - a.quarterWon || b.won - a.won || b.weightedPipeline - a.weightedPipeline,
  );
  const top = Math.max(1, ...withQuarter.map((r) => r.quarterWon));
  const leaders = withQuarter.map((r, i) => ({
    ...r,
    rank: i + 1,
    bar: anyTarget ? (r.target ? Math.min(1, r.quarterWon / r.target) : 0) : r.quarterWon / top,
  }));
  return { leaders, anyTarget };
}
