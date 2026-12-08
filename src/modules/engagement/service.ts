// engagement module - Engagement events (DC tours, demos, events) and the unified timeline.
// Owner: Dev C | Epic: E3 (docs/04-delivery/03-tickets.csv)
//
// Pure business logic - no DB access, no I/O. Unit tests live next to this file
// (`service.test.ts`).

import { EngagementType } from "@prisma/client";

import { DEFAULT_TIME_ZONE, dayStartIn, toISODate, zonedTime } from "@/lib/dates";

import {
  ENGAGEMENT_CHART_GROUPS,
  ENGAGEMENT_CHART_MONTHS,
  ENGAGEMENT_PAGE_SIZE,
  LOGGABLE_TYPES,
  type EngagementChartGroup,
  type EngagementListParams,
  type EngagementMonth,
  type LoggableType,
  CONVERSION_LOOKBACK_DAYS,
  CONVERSION_MIN_DEALS,
  TOUCH_BUCKETS,
  type ConversionRate,
  type EngagementConversion,
  type TouchBucket,
} from "./types";

// ---------- Engagement score (scoring spec, "Engagement score e") ----------

/**
 * What each event adds to the account engagement score, per
 * docs/01-product/02-scoring-and-grading-spec.md: DC tour 25, Demo 20, Event 10, Meeting 8,
 * Email replied 3 (an inbound email, EMAIL_IN). Every other type adds nothing.
 */
export const ENGAGEMENT_WEIGHTS: Record<EngagementType, number> = {
  DC_TOUR: 25,
  DEMO: 20,
  EVENT: 10,
  MEETING: 8,
  EMAIL_IN: 3,
  CALL: 0,
  EMAIL_OUT: 0,
  SMS: 0,
  WHATSAPP: 0,
  NOTE: 0,
};

/** Only events from the last 90 days count. */
export const ENGAGEMENT_WINDOW_DAYS = 90;
/** The score never goes above 100. */
export const ENGAGEMENT_CAP = 100;

const DAY_MS = 86_400_000;

export function engagementWeight(type: EngagementType): number {
  return ENGAGEMENT_WEIGHTS[type];
}

/** The oldest moment that still counts: `now` minus 90 days. */
export function engagementWindowStart(now: Date): Date {
  return new Date(now.getTime() - ENGAGEMENT_WINDOW_DAYS * DAY_MS);
}

export type ScoredEvent = { type: EngagementType; occurredAt: Date };

/**
 * Account engagement score: the sum of the weights of its events in the last 90 days (from the
 * window start up to `now`, both included), capped at 100. Future-dated events do not count yet.
 * The same rule feeds the opportunity score (`e` in the spec), so callers pass their own `now`.
 */
export function accountEngagementScore(events: readonly ScoredEvent[], now: Date): number {
  const from = engagementWindowStart(now).getTime();
  const to = now.getTime();
  let sum = 0;
  for (const e of events) {
    const at = e.occurredAt.getTime();
    if (at >= from && at <= to) sum += engagementWeight(e.type);
  }
  return Math.min(sum, ENGAGEMENT_CAP);
}

// ---------- Logging (E3-01) ----------

export function isLoggableType(type: string): type is LoggableType {
  return (LOGGABLE_TYPES as readonly string[]).includes(type);
}

/** The calendar date ("2026-11-30") of an instant in the organisation's zone (E12-16). */
export function localDate(at: Date, timeZone: string = DEFAULT_TIME_ZONE): string {
  return toISODate(at, { timeZone });
}

/**
 * When an event logged for a calendar date (picked in the organisation's zone) happened, stored
 * in UTC. Today means now, so it counts at once; an earlier day means noon on that day in the
 * zone. Null for a date that is not real or is in the future (the form logs what already
 * happened).
 */
export function occurredAtFromDate(
  date: string,
  now: Date,
  timeZone: string = DEFAULT_TIME_ZONE,
): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const noonUtc = new Date(`${date}T12:00:00.000Z`);
  if (Number.isNaN(noonUtc.getTime()) || noonUtc.toISOString().slice(0, 10) !== date) return null;
  const today = localDate(now, timeZone);
  if (date === today) return now;
  if (date > today) return null;
  return zonedTime(date, 12, timeZone);
}

// ---------- The /engagement list ----------

type Raw = Record<string, string | string[] | undefined>;

function first(v: string | string[] | undefined): string | undefined {
  return Array.isArray(v) ? v[0] : v;
}

function positiveInt(v: string | undefined, fallback: number): number {
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 ? n : fallback;
}

/** `?q&types&page` from the URL: unknown types dropped, each type once. */
export function parseEngagementListParams(raw: Raw): EngagementListParams {
  const types = (Array.isArray(raw.types) ? raw.types : [raw.types ?? ""])
    .flatMap((v) => v.split(","))
    .map((v) => v.trim())
    .filter((v): v is EngagementType => v in ENGAGEMENT_WEIGHTS);
  return {
    q: (first(raw.q) ?? "").trim().slice(0, 100),
    types: [...new Set(types)],
    page: positiveInt(first(raw.page), 1),
  };
}

export function engagementListToQuery(p: EngagementListParams): Record<string, string> {
  const out: Record<string, string> = {};
  if (p.q) out.q = p.q;
  if (p.types.length) out.types = p.types.join(",");
  if (p.page !== 1) out.page = String(p.page);
  return out;
}

export function pageCount(total: number, pageSize = ENGAGEMENT_PAGE_SIZE): number {
  return Math.max(1, Math.ceil(total / pageSize));
}

// ---------- Events per month (E3-06) ----------

const MONTH_LABEL = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

/** The months the chart covers, oldest first, ending with the current month in the zone. */
export function chartMonthKeys(
  now: Date,
  months = ENGAGEMENT_CHART_MONTHS,
  timeZone: string = DEFAULT_TIME_ZONE,
): string[] {
  const [y, m] = localDate(now, timeZone).split("-").map(Number) as [number, number];
  return Array.from({ length: months }, (_, i) => {
    const index = y * 12 + (m - 1) - (months - 1 - i);
    return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
  });
}

/** The first instant of the chart's oldest month (midnight in the zone), for the query. */
export function chartWindowStart(
  now: Date,
  months = ENGAGEMENT_CHART_MONTHS,
  timeZone: string = DEFAULT_TIME_ZONE,
): Date {
  const first = chartMonthKeys(now, months, timeZone)[0]!;
  return dayStartIn(`${first}-01`, timeZone);
}

function zeros<K extends string>(keys: readonly K[]): Record<K, number> {
  return Object.fromEntries(keys.map((k) => [k, 0])) as Record<K, number>;
}

/**
 * Events per month for the last 12 months (E3-06), by the month they happened in Lusaka. Events
 * outside the months (older, or dated in the future) are left out. Each month's total is the
 * number of its events, so it matches the event log for that month.
 */
export function monthlyEngagement(
  events: readonly ScoredEvent[],
  now: Date,
  months = ENGAGEMENT_CHART_MONTHS,
  timeZone: string = DEFAULT_TIME_ZONE,
): EngagementMonth[] {
  const keys = chartMonthKeys(now, months, timeZone);
  const firstYear = keys[0]!.slice(0, 4);
  const spansYears = firstYear !== keys[keys.length - 1]!.slice(0, 4);
  const rows = new Map<string, EngagementMonth>(
    keys.map((key) => [
      key,
      {
        key,
        label:
          MONTH_LABEL[Number(key.slice(5)) - 1]! +
          (spansYears && key.startsWith(firstYear) ? ` ${key.slice(2, 4)}` : ""),
        total: 0,
        byType: zeros(Object.values(EngagementType)),
        byGroup: zeros<EngagementChartGroup>(ENGAGEMENT_CHART_GROUPS.map((g) => g.key)),
      },
    ]),
  );
  for (const e of events) {
    const row = rows.get(localDate(e.occurredAt, timeZone).slice(0, 7));
    if (!row) continue;
    row.total += 1;
    row.byType[e.type] += 1;
    const group = ENGAGEMENT_CHART_GROUPS.find((g) =>
      (g.types as readonly EngagementType[]).includes(e.type),
    );
    if (group) row.byGroup[group.key] += 1;
  }
  return [...rows.values()];
}

// ---------- Engagement and won deals (PRD "Experiential engagement analytics") ----------

const DAY_MS = 24 * 60 * 60 * 1000;

function conversionRate(outcomes: readonly boolean[]): ConversionRate {
  const won = outcomes.filter(Boolean).length;
  const lost = outcomes.length - won;
  return { won, lost, rate: outcomes.length ? won / outcomes.length : null };
}

/**
 * How engagement goes with winning. Takes deals closed in the last `CONVERSION_WINDOW_DAYS`
 * (won or lost) and the engagement on their accounts; an event counts for a deal when it
 * happened in the `CONVERSION_LOOKBACK_DAYS` up to and including the close date, so nothing
 * logged after the decision is credited with it. Pure.
 */
export function engagementConversion(
  deals: readonly { accountId: string; won: boolean; closeDate: Date }[],
  events: readonly { accountId: string; type: EngagementType; occurredAt: Date }[],
): EngagementConversion {
  const byAccount = new Map<string, { type: EngagementType; at: number }[]>();
  for (const e of events) {
    const list = byAccount.get(e.accountId) ?? [];
    list.push({ type: e.type, at: e.occurredAt.getTime() });
    byAccount.set(e.accountId, list);
  }

  const typeOutcomes = new Map<LoggableType, boolean[]>(LOGGABLE_TYPES.map((t) => [t, []]));
  const none: boolean[] = [];
  const touchOutcomes = new Map<TouchBucket, boolean[]>(TOUCH_BUCKETS.map((b) => [b.key, []]));

  for (const d of deals) {
    const end = d.closeDate.getTime();
    const start = end - CONVERSION_LOOKBACK_DAYS * DAY_MS;
    const before = (byAccount.get(d.accountId) ?? []).filter((e) => e.at >= start && e.at <= end);
    const kinds = new Set(before.map((e) => e.type));
    let experienced = false;
    for (const t of LOGGABLE_TYPES) {
      if (kinds.has(t)) {
        typeOutcomes.get(t)!.push(d.won);
        experienced = true;
      }
    }
    if (!experienced) none.push(d.won);
    const bucket = TOUCH_BUCKETS.find((b) => before.length >= b.min && before.length <= b.max)!;
    touchOutcomes.get(bucket.key)!.push(d.won);
  }

  const byType = LOGGABLE_TYPES.map((type) => ({
    type,
    rate: conversionRate(typeOutcomes.get(type)!),
  }));
  const noExperience = conversionRate(none);

  const eligible = byType
    .filter((r) => r.rate.won + r.rate.lost >= CONVERSION_MIN_DEALS && r.rate.rate !== null)
    .sort((a, b) => b.rate.rate! - a.rate.rate!);
  const top = eligible[0];
  const best = top
    ? {
        type: top.type,
        rate: top.rate.rate!,
        multiple:
          noExperience.rate && noExperience.won + noExperience.lost >= CONVERSION_MIN_DEALS
            ? Math.round((top.rate.rate! / noExperience.rate) * 10) / 10
            : null,
      }
    : null;

  return {
    closed: deals.length,
    byType,
    noExperience,
    byTouches: TOUCH_BUCKETS.map((b) => ({
      bucket: b.key,
      label: b.label,
      rate: conversionRate(touchOutcomes.get(b.key)!),
    })),
    best,
  };
}
