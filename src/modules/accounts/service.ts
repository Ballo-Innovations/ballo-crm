// accounts module - Account 360, contacts, subscriptions.
// Owner: Dev A | Epic: E2 (docs/04-delivery/03-tickets.csv)
//
// Pure business logic - no DB access, no I/O. Unit tests live next to this file
// (`service.test.ts`).

import type { AccountKind, EngagementType, Lifecycle, Role, Serves, Tier } from "@prisma/client";
import { customParams, customParamsToQuery } from "@/modules/customfields/service";
import { CLOSED_STAGES, type StageKey } from "@/modules/pipeline/types";

import { DEFAULT_TIME_ZONE, toISODate } from "@/lib/dates";
import { mayAssignTo } from "@/lib/rbac";
import { DEFAULT_SECTOR_KEYS, type SectorKey } from "@/modules/sectors/types";

import {
  ACCOUNT_SORTS,
  MAX_BULK_IDS,
  EVENT_TYPES,
  LIFECYCLES,
  TIERS,
  type AccountListParams,
  type AccountOverview,
  type ServiceRow,
  type ServicesView,
  type WhitespaceProduct,
  type AccountRow,
  type AccountSortKey,
  type AccountSummary,
  type SortDir,
} from "./types";

export type { AccountRow } from "./types";

export const DEFAULT_PAGE_SIZE = 25;
export const MAX_PAGE_SIZE = 100;
const MAX_SEARCH = 100;
const DEFAULT_SORT: AccountSortKey = "arr";
const DEFAULT_DIR: SortDir = "desc";

/** Columns that start highest first when picked; the rest start A to Z. */
const NUMERIC_SORTS = new Set<AccountSortKey>(["arr", "pipeline", "engagement"]);

type Raw = Record<string, string | string[] | undefined>;

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** "A,B" or ?x=A&x=B, keeping only known values, each once. */
function list<T extends string>(v: string | string[] | undefined, allowed: readonly T[]): T[] {
  const values = (Array.isArray(v) ? v : [v ?? ""]).flatMap((s) => s.split(","));
  return [...new Set(values)].filter((s): s is T => (allowed as readonly string[]).includes(s));
}

function int(v: string | undefined, fallback: number, max = Number.MAX_SAFE_INTEGER): number {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1) return fallback;
  return Math.min(n, max);
}

/**
 * Reads the list's URL state. Unknown values are dropped rather than rejected: URLs are
 * shared and hand-edited, and a bad filter should never break the page. `sectorKeys` are the
 * organisation's own sectors (E12-15).
 */
export function parseListParams(
  raw: Raw,
  sectorKeys: readonly SectorKey[] = DEFAULT_SECTOR_KEYS,
): AccountListParams {
  const sortRaw = first(raw.sort) ?? "";
  const desc = sortRaw.startsWith("-");
  const key = (desc ? sortRaw.slice(1) : sortRaw) as AccountSortKey;
  const known = ACCOUNT_SORTS.includes(key);
  const kind = KIND_PARAM[first(raw.kind) ?? ""];
  return {
    q: (first(raw.q) ?? "").trim().slice(0, MAX_SEARCH),
    ...(kind ? { kind } : {}),
    sector: list(raw.sector, sectorKeys),
    tier: list(raw.tier, TIERS),
    lifecycle: list(raw.lifecycle, LIFECYCLES),
    sort: known ? key : DEFAULT_SORT,
    dir: known ? (desc ? "desc" : "asc") : DEFAULT_DIR,
    ...customParams(raw),
    ...idsParam(raw.ids),
    ...(first(raw.view) === "cards" ? { view: "cards" as const } : {}),
    page: int(first(raw.page), 1),
    pageSize: int(first(raw.pageSize), DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE),
  };
}

/** `ids=a,b`: record ids only (letters, digits, - and _), at most MAX_BULK_IDS. */
function idsParam(v: string | string[] | undefined): { ids?: string[] } {
  const ids = [
    ...new Set(
      (Array.isArray(v) ? v : [v ?? ""])
        .flatMap((s) => s.split(","))
        .map((s) => s.trim())
        .filter((s) => /^[A-Za-z0-9_-]{1,64}$/.test(s)),
    ),
  ].slice(0, MAX_BULK_IDS);
  return ids.length ? { ids } : {};
}

/** The URL query for the params, leaving out defaults so links stay short. */
export function listParamsToQuery(p: AccountListParams): Record<string, string> {
  const out: Record<string, string> = {};
  if (p.q) out.q = p.q;
  if (p.kind) out.kind = p.kind === "PERSON" ? "person" : "organisation";
  if (p.sector.length) out.sector = p.sector.join(",");
  if (p.tier.length) out.tier = p.tier.join(",");
  if (p.lifecycle.length) out.lifecycle = p.lifecycle.join(",");
  if (p.sort !== DEFAULT_SORT || p.dir !== DEFAULT_DIR) {
    out.sort = `${p.dir === "desc" ? "-" : ""}${p.sort}`;
  }
  Object.assign(out, customParamsToQuery(p));
  if (p.ids?.length) out.ids = p.ids.join(",");
  if (p.view === "cards") out.view = "cards";
  if (p.page !== 1) out.page = String(p.page);
  if (p.pageSize !== DEFAULT_PAGE_SIZE) out.pageSize = String(p.pageSize);
  return out;
}

/** Clicking a column: flip it if it is the current sort, otherwise start it its natural way. */
export function toggleSort(
  current: { sort: AccountSortKey; dir: SortDir },
  key: AccountSortKey,
): { sort: AccountSortKey; dir: SortDir } {
  if (current.sort === key) return { sort: key, dir: current.dir === "asc" ? "desc" : "asc" };
  return { sort: key, dir: NUMERIC_SORTS.has(key) ? "desc" : "asc" };
}

const CLOSED = new Set<StageKey>(CLOSED_STAGES);

export type RawAccount = {
  id: string;
  kind?: AccountKind;
  name: string;
  city: string | null;
  sector: SectorKey;
  sectorOption: { name: string };
  tier: Tier;
  lifecycle: Lifecycle;
  engagementScore: number;
  owner: { name: string };
  subscriptions: { annualValue: number; active: boolean }[];
  opportunities: { amount: number; stage: StageKey }[];
  customFields?: unknown;
};

/** ARR is the sum of active subscriptions; pipeline is every deal not yet won or lost. */
export function toAccountRow(a: RawAccount): AccountRow {
  return {
    id: a.id,
    name: a.name,
    city: a.city,
    sector: a.sector,
    sectorName: a.sectorOption.name,
    tier: a.tier,
    lifecycle: a.lifecycle,
    engagementScore: a.engagementScore,
    owner: a.owner.name,
    arr: a.subscriptions.reduce((sum, s) => (s.active ? sum + s.annualValue : sum), 0),
    pipeline: a.opportunities.reduce((sum, o) => (CLOSED.has(o.stage) ? sum : sum + o.amount), 0),
    ...(a.customFields !== undefined ? { customFields: a.customFields } : {}),
    ...(a.kind !== undefined ? { kind: a.kind } : {}),
  };
}

// Business order, not alphabetical: Tier 1 first, lifecycle along the customer journey.
const TIER_ORDER = new Map(TIERS.map((t, i) => [t, i]));
const LIFECYCLE_ORDER = new Map(LIFECYCLES.map((l, i) => [l, i]));
const text = (a: string, b: string) => a.localeCompare(b, "en", { sensitivity: "base" });

const COMPARE: Record<AccountSortKey, (a: AccountRow, b: AccountRow) => number> = {
  name: (a, b) => text(a.name, b.name),
  sector: (a, b) => text(a.sectorName, b.sectorName),
  tier: (a, b) => TIER_ORDER.get(a.tier)! - TIER_ORDER.get(b.tier)!,
  lifecycle: (a, b) => LIFECYCLE_ORDER.get(a.lifecycle)! - LIFECYCLE_ORDER.get(b.lifecycle)!,
  owner: (a, b) => text(a.owner, b.owner),
  arr: (a, b) => a.arr - b.arr,
  pipeline: (a, b) => a.pipeline - b.pipeline,
  engagement: (a, b) => a.engagementScore - b.engagementScore,
};

/** A sorted copy; ties always break by name A to Z so the order is stable. */
export function sortRows(rows: AccountRow[], sort: AccountSortKey, dir: SortDir): AccountRow[] {
  const sign = dir === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => COMPARE[sort](a, b) * sign || COMPARE.name(a, b));
}

/** Totals and per-lifecycle counts for the tiles and tabs above the accounts list. */
export function summariseAccounts(rows: AccountRow[]): AccountSummary {
  const counts = Object.fromEntries(LIFECYCLES.map((l) => [l, 0])) as Record<Lifecycle, number>;
  const s: AccountSummary = {
    arr: 0,
    accounts: rows.length,
    pipeline: 0,
    withPipeline: 0,
    atRiskArr: 0,
    atRisk: 0,
    counts,
  };
  for (const r of rows) {
    s.arr += r.arr;
    s.pipeline += r.pipeline;
    if (r.pipeline > 0) s.withPipeline += 1;
    if (r.lifecycle === "AT_RISK") {
      s.atRiskArr += r.arr;
      s.atRisk += 1;
    }
    counts[r.lifecycle] += 1;
  }
  return s;
}

/** One page of rows; a page past the end shows the last page. */
export function paginate<T>(rows: T[], page: number, pageSize: number) {
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize));
  const current = Math.min(Math.max(1, page), pageCount);
  const start = (current - 1) * pageSize;
  return {
    rows: rows.slice(start, start + pageSize),
    page: current,
    pageCount,
    total: rows.length,
  };
}

export type RawAccountOverview = Omit<RawAccount, "opportunities"> & {
  healthScore: number;
  opportunities: { amount: number; weightedValue: number; stage: StageKey }[];
};

/** Header fields and Overview numbers (E2-02); open deals are those not won or lost. */
export function toAccountOverview(a: RawAccountOverview): AccountOverview {
  const open = a.opportunities.filter((o) => !CLOSED.has(o.stage));
  return {
    ...(a.kind !== undefined ? { kind: a.kind } : {}),
    id: a.id,
    name: a.name,
    city: a.city,
    sector: a.sector,
    sectorName: a.sectorOption.name,
    tier: a.tier,
    lifecycle: a.lifecycle,
    owner: a.owner.name,
    arr: a.subscriptions.reduce((sum, s) => (s.active ? sum + s.annualValue : sum), 0),
    pipeline: open.reduce((sum, o) => sum + o.amount, 0),
    weightedPipeline: open.reduce((sum, o) => sum + o.weightedValue, 0),
    openDeals: open.length,
    engagementScore: a.engagementScore,
    healthScore: a.healthScore,
    ...(a.customFields !== undefined ? { customFields: a.customFields } : {}),
  };
}

/** Health is stored 0 to 1 and shown with one decimal, as in the wireframe ("Health 0.9"). */
export function formatHealth(h: number): string {
  return h.toFixed(1);
}

/**
 * The account's owner after an edit: managers and admins (edit scope "all") may hand it to
 * someone else; anyone else's request is ignored and the owner stays.
 */
export function resolveAccountOwner(
  user: { id: string; role: Role; reportIds?: readonly string[] | null },
  current: string,
  requested: string | undefined,
): string {
  return requested !== undefined && mayAssignTo(user, requested) ? requested : current;
}

export { formatPhone, normalizePhone } from "./phone";

export type RawSubscription = {
  id: string;
  productCode: string;
  annualValue: number;
  usagePct: number | null;
  active: boolean;
  startDate: Date;
  endDate: Date | null;
};

/**
 * Services tab (E2-04): active services biggest first, ended ones apart, and the whitespace -
 * catalogue products with no active subscription, at list price. Subscriptions are the
 * "service usage" that drives whitespace and the recommender (data model).
 */
export function toServices(subs: RawSubscription[], catalogue: WhitespaceProduct[]): ServicesView {
  const byCode = new Map(catalogue.map((p) => [p.code, p]));
  const row = (s: RawSubscription): ServiceRow => {
    const p = byCode.get(s.productCode);
    return {
      id: s.id,
      code: s.productCode,
      name: p?.name ?? s.productCode,
      category: p?.category ?? null,
      annualValue: s.annualValue,
      usagePct: s.usagePct,
      startDate: s.startDate,
      endDate: s.endDate,
    };
  };
  const biggest = (a: ServiceRow, b: ServiceRow) =>
    b.annualValue - a.annualValue || text(a.name, b.name);
  const active = subs
    .filter((s) => s.active)
    .map(row)
    .sort(biggest);
  const owned = new Set(active.map((s) => s.code));
  const whitespace = catalogue
    .filter((p) => !owned.has(p.code))
    .sort((a, b) => b.listPrice - a.listPrice || text(a.name, b.name));
  return {
    active,
    ended: subs
      .filter((s) => !s.active)
      .map(row)
      .sort(biggest),
    arr: active.reduce((sum, s) => sum + s.annualValue, 0),
    whitespace,
    whitespaceValue: whitespace.reduce((sum, p) => sum + p.listPrice, 0),
  };
}

/** Usage bands for the bar: high use is an upsell signal, low use a risk signal. */
export function usageLevel(pct: number | null): "unknown" | "low" | "normal" | "high" {
  if (pct === null) return "unknown";
  if (pct >= 80) return "high";
  if (pct >= 40) return "normal";
  return "low";
}

// ---------- Timeline (E2-05) ----------

/** Engagement weights from the scoring spec ("Engagement score"): what each event adds. */
const EVENT_POINTS: Partial<Record<EngagementType, number>> = {
  DC_TOUR: 25,
  DEMO: 20,
  EVENT: 10,
  MEETING: 8,
  EMAIL_IN: 3, // "Email replied"
};

export function eventPoints(type: EngagementType): number {
  return EVENT_POINTS[type] ?? 0;
}

/** The timeline's `?types=` filter: known types only, each once. */
export function parseEventTypes(raw: string | string[] | undefined): EngagementType[] {
  return list(raw, EVENT_TYPES);
}

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
const DAY_MS = 86_400_000;

/** Midnight UTC of the event's calendar day in the zone, and the Monday of its week. */
function localDay(d: Date, timeZone: string) {
  const iso = toISODate(d, { timeZone });
  const day = Date.parse(`${iso}T00:00:00Z`);
  const weekday = (new Date(day).getUTCDay() + 6) % 7; // Monday 0
  return {
    day,
    monday: day - weekday * DAY_MS,
    year: Number(iso.slice(0, 4)),
    month: Number(iso.slice(5, 7)),
  };
}

/**
 * Newest first, grouped "This week", "Last week", then by month ("November 2026"), in the
 * organisation's time zone (E12-16; design system, "Activity timeline": weekly log).
 */
export function groupTimeline<T extends { occurredAt: Date }>(
  items: T[],
  now: Date = new Date(),
  timeZone: string = DEFAULT_TIME_ZONE,
): { label: string; items: T[] }[] {
  const thisMonday = localDay(now, timeZone).monday;
  const lastMonday = thisMonday - 7 * DAY_MS;
  const groups: { label: string; items: T[] }[] = [];
  const sorted = [...items].sort((a, b) => b.occurredAt.getTime() - a.occurredAt.getTime());
  for (const item of sorted) {
    const d = localDay(item.occurredAt, timeZone);
    const label =
      d.day >= thisMonday
        ? "This week"
        : d.day >= lastMonday
          ? "Last week"
          : `${MONTH_NAMES[d.month - 1]} ${d.year}`;
    const last = groups.at(-1);
    if (last?.label === label) last.items.push(item);
    else groups.push({ label, items: [item] });
  }
  return groups;
}

/** E21-01: `kind=person|organisation` in the URL. */
const KIND_PARAM: Record<string, AccountKind | undefined> = {
  person: "PERSON",
  organisation: "ORGANISATION",
};

/**
 * E21-01: what a converted lead becomes. An organisation that serves people makes a person; one
 * that serves both makes a person when the lead names no company (or names the person).
 */
export function kindForConvert(serves: Serves, company: string, contactName: string): AccountKind {
  if (serves === "PEOPLE") return "PERSON";
  const c = company.trim().toLowerCase();
  if (serves === "BOTH" && (!c || c === contactName.trim().toLowerCase())) return "PERSON";
  return "ORGANISATION";
}

/** A person's full name, as their PERSON account is called. */
export function personName(firstName: string, lastName: string): string {
  return `${firstName.trim()} ${lastName.trim()}`.trim();
}
