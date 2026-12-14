// dashboards module - the KPI catalogue (E21-03). Which figures an organisation's executive
// dashboard shows, in its own order, and a pure function for each new figure. The first five
// are today's strip, computed in service.ts, and are the B2B default.

import { dayStartIn, toISODate } from "@/lib/dates";
import { isOpenStage } from "@/modules/pipeline/service";

const DAY = 24 * 60 * 60 * 1000;

export const KPI_KEYS = [
  "arr",
  "pipeline",
  "forecast",
  "winRate",
  "cycle",
  "newLeads",
  "conversion",
  "wonThisMonth",
  "openPipeline",
  "engagementWeek",
  "attendance",
  "overdueFollowUps",
  "revenue",
  "collected",
] as const;
export type KpiKey = (typeof KPI_KEYS)[number];

export const MAX_KPIS = 6;

/** What each figure is, for the Settings picker and Brutus. */
export const KPI_CATALOGUE: Record<KpiKey, { title: string; about: string }> = {
  arr: { title: "Total won", about: "Annual recurring revenue, or the count won for count goals" },
  pipeline: { title: "Weighted pipeline", about: "Open deals weighted by their chance to close" },
  forecast: { title: "Quarter forecast", about: "Likely and possible this quarter" },
  winRate: { title: "Win rate", about: "Won of closed in the last 12 months" },
  cycle: { title: "Average deal cycle", about: "Days from created to won" },
  newLeads: { title: "New leads", about: "Leads that came in during the last 30 days" },
  conversion: { title: "Conversion rate", about: "Leads from the last 90 days that converted" },
  wonThisMonth: { title: "Won this month", about: "Deals won since the 1st, and their value" },
  openPipeline: { title: "Open pipeline", about: "The full value of every open deal" },
  engagementWeek: { title: "Engagement this week", about: "Calls, visits and messages, 7 days" },
  attendance: { title: "Attendance", about: "Check-ins at events in the last 30 days" },
  overdueFollowUps: { title: "Overdue follow-ups", about: "Open tasks past their due time" },
  revenue: { title: "Revenue, 12 months", about: "The value of deals won in the last 12 months" },
  collected: { title: "Collected this month", about: "Payments received since the 1st (E21-15)" },
};

/** Today's strip: what an organisation selling to businesses sees unless it changes it. */
export const B2B_KPIS: readonly KpiKey[] = ["arr", "pipeline", "forecast", "winRate", "cycle"];
/** For organisations serving people (churches, schools, clinics, charities). */
export const PEOPLE_KPIS: readonly KpiKey[] = [
  "newLeads",
  "conversion",
  "wonThisMonth",
  "attendance",
  "overdueFollowUps",
];
const PEOPLE_PACKS = new Set(["church", "school", "ngo", "clinic"]);

export function defaultKpis(pack: string): readonly KpiKey[] {
  return PEOPLE_PACKS.has(pack) ? PEOPLE_KPIS : B2B_KPIS;
}

export const isKpiKey = (k: unknown): k is KpiKey =>
  typeof k === "string" && (KPI_KEYS as readonly string[]).includes(k);

// ---- Figures built from the organisation's own setup ----
//
// Beside the catalogue, a dashboard may show figures made from what the organisation set up:
// how many are at one of its stages, in one of its groups, or open for one of its offerings.
// Stored in the same list as `stage:<stage key>`, `sector:<sector key>`, `product:<code>`.

export const OWN_FIGURE_TYPES = ["stage", "sector", "product"] as const;
export type OwnFigureType = (typeof OWN_FIGURE_TYPES)[number];
export type OwnFigure = { type: OwnFigureType; ref: string };
/** A catalogue key or an own figure, as stored. */
export type DashboardKey = string;

const OWN_FIGURE = /^(stage|sector|product):([^\s:][^:]{0,79})$/;

export function parseOwnFigure(key: unknown): OwnFigure | null {
  if (typeof key !== "string") return null;
  const m = key.match(OWN_FIGURE);
  return m ? { type: m[1] as OwnFigureType, ref: m[2]! } : null;
}

export const ownFigureKey = (f: OwnFigure): DashboardKey => `${f.type}:${f.ref}`;

export const isDashboardKey = (k: unknown): k is DashboardKey =>
  isKpiKey(k) || parseOwnFigure(k) !== null;

/** Catalogue keys and own figures, each once, at most six, in the order given. */
export function cleanDashboardKeys(raw: unknown): DashboardKey[] {
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.filter(isDashboardKey))].slice(0, MAX_KPIS);
}

/**
 * The figures the dashboard shows, own figures included: the organisation's list, else its
 * pack's default. The forecast goes when the organisation has it switched off (E20-06).
 */
export function resolveDashboardKeys(
  stored: readonly string[],
  pack: string,
  disabledFeatures: readonly string[] = [],
): DashboardKey[] {
  const own = cleanDashboardKeys(stored);
  const list = own.length ? own : [...defaultKpis(pack)];
  return disabledFeatures.includes("forecast") ? list.filter((k) => k !== "forecast") : list;
}

/** The words an own figure is labelled with. */
export type OwnFigureWords = { dealMany: string; accountMany: string };

/** "Admissions at Campus tour", "Families in Primary", "Open admissions for Grade 8". */
export function ownFigureLabel(type: OwnFigureType, name: string, w: OwnFigureWords): string {
  if (type === "stage") return `${w.dealMany} at ${name}`;
  if (type === "sector") return `${w.accountMany} in ${name}`;
  return `Open ${w.dealMany.toLowerCase()} for ${name}`;
}

/** Known keys, each once, at most six, in the order given. */
export function cleanKpis(raw: unknown): KpiKey[] {
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.filter(isKpiKey))].slice(0, MAX_KPIS);
}

/**
 * The figures the dashboard shows: the organisation's own list, else its pack's default. The
 * forecast goes when the organisation has the forecast switched off (E20-06).
 */
export function resolveKpis(
  stored: readonly string[],
  pack: string,
  disabledFeatures: readonly string[] = [],
): KpiKey[] {
  const own = cleanKpis(stored);
  const list = own.length ? own : [...defaultKpis(pack)];
  return disabledFeatures.includes("forecast") ? list.filter((k) => k !== "forecast") : list;
}

// ---- The new figures, each a pure function of rows. ----

/** Leads that came in during the last `days` days. Suggested and rejected ones do not count. */
export function newLeadsCount(
  leads: readonly { createdAt: Date; status: string }[],
  now: Date,
  days = 30,
): number {
  const since = now.getTime() - days * DAY;
  return leads.filter(
    (l) =>
      l.createdAt.getTime() >= since &&
      l.createdAt <= now &&
      l.status !== "SUGGESTED" &&
      l.status !== "REJECTED",
  ).length;
}

/** Share of the last `days` days' leads that converted, 0 to 1; null with no leads. */
export function conversionRate(
  leads: readonly { createdAt: Date; status: string }[],
  now: Date,
  days = 90,
): number | null {
  const since = now.getTime() - days * DAY;
  const counted = leads.filter(
    (l) =>
      l.createdAt.getTime() >= since &&
      l.createdAt <= now &&
      l.status !== "SUGGESTED" &&
      l.status !== "REJECTED",
  );
  if (!counted.length) return null;
  return counted.filter((l) => l.status === "CONVERTED").length / counted.length;
}

/** Deals won since the 1st of this month in the organisation's time zone. */
export function wonThisMonth(
  deals: readonly { wonAt: Date | null; amount: number }[],
  now: Date,
  timeZone: string,
): { count: number; value: number } {
  const start = dayStartIn(`${toISODate(now, { timeZone }).slice(0, 7)}-01`, timeZone);
  const won = deals.filter((d) => d.wonAt && d.wonAt >= start && d.wonAt <= now);
  return { count: won.length, value: won.reduce((s, d) => s + d.amount, 0) };
}

/** The full value of every open deal, and how many there are. */
export function openPipeline(deals: readonly { stage: string; amount: number }[]): {
  count: number;
  value: number;
} {
  const open = deals.filter((d) => isOpenStage(d.stage));
  return { count: open.length, value: open.reduce((s, d) => s + d.amount, 0) };
}

/** Engagement logged in the last 7 days. */
export function engagementThisWeek(events: readonly { occurredAt: Date }[], now: Date): number {
  const since = now.getTime() - 7 * DAY;
  return events.filter((e) => e.occurredAt.getTime() >= since && e.occurredAt <= now).length;
}

/** Check-ins at events in the last `days` days, and the average per event held. */
export function attendance(
  events: readonly { startsAt: Date; attended: number }[],
  now: Date,
  days = 30,
): { checkIns: number; events: number; perEvent: number | null } {
  const since = now.getTime() - days * DAY;
  const held = events.filter((e) => e.startsAt.getTime() >= since && e.startsAt <= now);
  const checkIns = held.reduce((s, e) => s + e.attended, 0);
  return {
    checkIns,
    events: held.length,
    perEvent: held.length ? Math.round(checkIns / held.length) : null,
  };
}

/** Open tasks past their due time. */
export function overdueFollowUps(
  tasks: readonly { dueAt: Date; doneAt: Date | null }[],
  now: Date,
): number {
  return tasks.filter((t) => !t.doneAt && t.dueAt < now).length;
}

/** The value of deals won in the last 12 months. */
export function revenue12Months(
  deals: readonly { wonAt: Date | null; amount: number }[],
  now: Date,
): number {
  const since = new Date(now);
  since.setUTCFullYear(since.getUTCFullYear() - 1);
  return deals
    .filter((d) => d.wonAt && d.wonAt > since && d.wonAt <= now)
    .reduce((s, d) => s + d.amount, 0);
}
