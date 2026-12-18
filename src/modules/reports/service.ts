// reports module - pure rules (E17-07): checking a definition against the source's fields,
// filtering, grouping and measuring rows, paging and CSV. No database here.

import { formatDate } from "@/lib/dates";
import { AppError } from "@/lib/errors";
import { formatCount, type GoalUnit } from "@/lib/goal-unit";
import { DEFAULT_CURRENCY, formatMoney, toMinorUnits } from "@/lib/money";

/** The organisation's currency, and its deal unit when deals count something (E21-02). */
export type ReportMoney = string | { currency: string; unit?: GoalUnit };

function moneyOf(m: ReportMoney): { currency: string; unit?: GoalUnit } {
  return typeof m === "string" ? { currency: m } : m;
}

/** The unit a field's numbers count in, when it is a deal value and deals are counts. */
function countUnit(field: Pick<ReportField, "deal">, m: ReportMoney): GoalUnit | undefined {
  return field.deal ? moneyOf(m).unit : undefined;
}
import { toCsv } from "@/modules/csv/service";
import { organisationFieldWord } from "@/modules/industry/service";
import type { NounKey, Vocabulary } from "@/modules/industry/types";
import { LOST_STAGE, WON_STAGE } from "@/modules/pipeline/types";

import {
  MAX_GROUPS,
  MEASURE_LABEL,
  PAGE_SIZE,
  ROW_CAP,
  SOURCE_FIELDS,
  SOURCE_LABEL,
  definitionSchema,
  type FilterOp,
  type ReportDefinition,
  type ReportField,
  type ReportGroup,
  type ReportLabels,
  type ReportResult,
  type ReportRow,
  type ReportSource,
} from "./types";

export function fieldOf(
  source: ReportSource,
  key: string | null | undefined,
): ReportField | undefined {
  return key ? SOURCE_FIELDS[source].find((f) => f.key === key) : undefined;
}

/** The record each source lists, so its name follows the organisation's words (page review). */
export const SOURCE_NOUN: Readonly<Record<ReportSource, NounKey | null>> = {
  leads: "lead",
  deals: "deal",
  accounts: "account",
  activities: "engagement",
  contracts: "contract",
  quotes: null,
};

/**
 * The fields named after a record, by source, so their labels follow the organisation's words
 * too. "organisation" is a lead's organisation field: "Company" for B2B, a school's "Family".
 */
const FIELD_NOUN: Record<ReportSource, Readonly<Record<string, NounKey | "organisation">>> = {
  leads: { company: "organisation", contactName: "contact", sector: "sector" },
  deals: { name: "deal", account: "account", sector: "sector" },
  accounts: { name: "account", sector: "sector" },
  activities: { title: "engagement", account: "account", sector: "sector" },
  contracts: { title: "contract", account: "account" },
  quotes: { deal: "deal", account: "account" },
};

/**
 * A source's name in the organisation's words (`v`): "Enquiries" for a school's leads,
 * "Opportunities" for B2B deals. Without an organisation, the table's own name.
 */
export function sourceLabel(source: ReportSource, v?: Vocabulary): string {
  const noun = SOURCE_NOUN[source];
  return v && noun ? v.nouns[noun].many : SOURCE_LABEL[source];
}

/**
 * A field's label in the organisation's words (`v`): a school's deals list "Admission" and
 * "Family". Fields that are not a record keep their label, as they do without an organisation.
 */
export function fieldLabel(
  source: ReportSource,
  field: Pick<ReportField, "key" | "label">,
  v?: Vocabulary,
): string {
  const noun = v ? FIELD_NOUN[source][field.key] : undefined;
  if (!v || !noun) return field.label;
  return noun === "organisation" ? organisationFieldWord(v) : v.nouns[noun].one;
}

/** What a report measures, as a heading: "Count", or "Sum of amount". */
export function measureLabel(def: ReportDefinition, v?: Vocabulary): string {
  const field = fieldOf(def.source, def.measure.field);
  if (def.measure.fn === "count" || !field) return MEASURE_LABEL.count;
  return `${MEASURE_LABEL[def.measure.fn]} of ${fieldLabel(def.source, field, v).toLowerCase()}`;
}

const OPS_FOR: Record<ReportField["kind"], readonly FilterOp[]> = {
  text: ["is", "not", "contains"],
  enum: ["is", "not"],
  number: ["is", "not", "gte", "lte"],
  money: ["is", "not", "gte", "lte"],
  date: ["is", "gte", "lte"],
};

export function opsFor(field: ReportField): readonly FilterOp[] {
  return OPS_FOR[field.kind];
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** What is wrong with a definition, as sentences; empty when it can run. */
export function checkDefinition(def: ReportDefinition): string[] {
  const errors: string[] = [];
  const f = (k: string) => fieldOf(def.source, k);
  for (const c of def.columns) if (!f(c)) errors.push(`There is no ${c} column on ${def.source}.`);
  for (const flt of def.filters) {
    const field = f(flt.field);
    if (!field) {
      errors.push(`There is no ${flt.field} to filter ${def.source} by.`);
      continue;
    }
    if (!OPS_FOR[field.kind].includes(flt.op)) {
      errors.push(`${field.label} can't be filtered with "${flt.op}".`);
    } else if (field.kind === "enum" && !field.values?.includes(flt.value)) {
      errors.push(`${flt.value || "Blank"} is not a ${field.label}.`);
    } else if (
      (field.kind === "number" || field.kind === "money") &&
      !Number.isFinite(Number(flt.value))
    ) {
      errors.push(`${field.label} needs a number.`);
    } else if (field.kind === "date" && !DATE_RE.test(flt.value)) {
      errors.push(`${field.label} needs a date (YYYY-MM-DD).`);
    }
  }
  const group = def.groupBy ? f(def.groupBy) : undefined;
  if (def.groupBy && (!group || group.kind === "number" || group.kind === "money")) {
    errors.push("Group by a text, choice or date field.");
  }
  if (def.measure.fn !== "count") {
    const m = f(def.measure.field ?? "");
    if (!m || (m.kind !== "number" && m.kind !== "money")) {
      errors.push("A sum or an average needs a number or money field.");
    }
  }
  if (def.view !== "table" && !def.groupBy) errors.push("A chart needs a group.");
  return errors;
}

/** Parses and checks a definition, or a VALIDATION error naming every problem. */
export function parseDefinition(raw: unknown): ReportDefinition {
  const parsed = definitionSchema.safeParse(raw);
  if (!parsed.success) {
    throw new AppError("VALIDATION", parsed.error.issues[0]?.message ?? "That report can't run.");
  }
  const def = parsed.data;
  // No columns picked: the source's first five.
  if (!def.columns.length) def.columns = SOURCE_FIELDS[def.source].slice(0, 5).map((c) => c.key);
  const errors = checkDefinition(def);
  if (errors.length) throw new AppError("VALIDATION", errors.join(" "));
  return def;
}

function matches(
  row: ReportRow,
  field: ReportField,
  op: FilterOp,
  value: string,
  money: ReportMoney,
): boolean {
  const { currency } = moneyOf(money);
  const v = row[field.key];
  if (field.kind === "number" || field.kind === "money") {
    // Money filters are typed in the main unit of the organisation's currency (E12-16).
    const n =
      field.kind === "money" && !countUnit(field, money)
        ? toMinorUnits(Number(value), currency)
        : Number(value);
    if (typeof v !== "number") return op === "not";
    return op === "is" ? v === n : op === "not" ? v !== n : op === "gte" ? v >= n : v <= n;
  }
  const s = v === null || v === undefined ? "" : String(v);
  if (field.kind === "date") {
    const day = s.slice(0, 10);
    if (!day) return false;
    return op === "is" ? day === value : op === "gte" ? day >= value : day <= value;
  }
  const a = s.toLowerCase();
  const b = value.toLowerCase();
  return op === "is" ? a === b : op === "not" ? a !== b : a.includes(b);
}

export function applyFilters(
  rows: readonly ReportRow[],
  def: ReportDefinition,
  currency: ReportMoney = DEFAULT_CURRENCY,
): ReportRow[] {
  const checks = def.filters
    .map((f) => ({ ...f, field: fieldOf(def.source, f.field) }))
    .filter((f): f is typeof f & { field: ReportField } => !!f.field);
  return rows.filter((r) => checks.every((c) => matches(r, c.field, c.op, c.value, currency)));
}

/** A group's key: the value, or its month for a date. */
function groupKey(field: ReportField, v: ReportRow[string]): string {
  if (v === null || v === undefined || v === "") return "";
  return field.kind === "date" ? String(v).slice(0, 7) : String(v);
}

/** Counts, sums or averages per group: dates oldest month first, the rest biggest first. */
export function aggregate(rows: readonly ReportRow[], def: ReportDefinition): ReportGroup[] {
  const field = fieldOf(def.source, def.groupBy);
  if (!field) return [];
  const m = def.measure.field;
  const acc = new Map<string, { sum: number; count: number }>();
  for (const r of rows) {
    const k = groupKey(field, r[field.key]);
    const g = acc.get(k) ?? { sum: 0, count: 0 };
    g.count += 1;
    const n = m ? r[m] : null;
    if (typeof n === "number") g.sum += n;
    acc.set(k, g);
  }
  const groups = [...acc.entries()].map(([key, g]) => ({
    key,
    label: key === "" ? "Not set" : key,
    count: g.count,
    value:
      def.measure.fn === "count"
        ? g.count
        : def.measure.fn === "sum"
          ? g.sum
          : Math.round(g.sum / g.count),
  }));
  groups.sort((a, b) =>
    field.kind === "date"
      ? a.key.localeCompare(b.key)
      : b.value - a.value || a.label.localeCompare(b.label),
  );
  return groups.slice(0, MAX_GROUPS);
}

/** Runs a definition over the source's rows (already scoped to what the viewer may see). */
export function runOnRows(
  rows: readonly ReportRow[],
  def: ReportDefinition,
  page = 1,
  opts: { capped?: boolean; currency?: ReportMoney } = {},
): ReportResult {
  const kept = applyFilters(rows, def, opts.currency);
  const columns = def.columns
    .map((c) => fieldOf(def.source, c))
    .filter((c): c is ReportField => !!c);
  const pageCount = Math.max(1, Math.ceil(kept.length / PAGE_SIZE));
  const p = Math.min(Math.max(1, page), pageCount);
  return {
    columns,
    rows: kept
      .slice((p - 1) * PAGE_SIZE, p * PAGE_SIZE)
      .map((r) => Object.fromEntries(columns.map((c) => [c.key, r[c.key] ?? null]))),
    groups: def.groupBy ? aggregate(kept, def) : null,
    total: kept.length,
    page: p,
    pageCount,
    capped: opts.capped ?? rows.length >= ROW_CAP,
  };
}

/** A field to format: its kind, and its key when the organisation names its values. */
type Shown = Pick<ReportField, "kind" | "deal"> & { key?: string };

/**
 * A cell as people read it: the organisation's name for a stored key (a stage, page review),
 * money in the organisation's currency (E12-16), a date as "10 Jan 2031". Dates are the UTC day,
 * the same day the filters and month groups use.
 */
export function formatCell(
  field: Shown,
  v: ReportRow[string],
  money: ReportMoney = DEFAULT_CURRENCY,
  labels?: ReportLabels,
): string {
  if (v === null || v === undefined || v === "") return "-";
  const named = field.key ? labels?.[field.key]?.[String(v)] : undefined;
  if (named) return named;
  const unit = countUnit(field, money);
  if (unit && typeof v === "number") return formatCount(v, unit);
  if (field.kind === "money" && typeof v === "number")
    return formatMoney(v, moneyOf(money).currency);
  if (field.kind === "date") return formatDate(String(v), { timeZone: "UTC" });
  if (field.kind === "enum")
    return String(v).charAt(0) + String(v).slice(1).toLowerCase().replace(/_/g, " ");
  return String(v);
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** A group's name as people read it: "Not set", a month as "Jan 2031", or the cell's words. */
export function groupLabel(
  field: Shown,
  key: string,
  money: ReportMoney = DEFAULT_CURRENCY,
  labels?: ReportLabels,
): string {
  if (!key) return "Not set";
  if (field.kind === "date") {
    const [year, month] = key.split("-");
    const name = MONTHS[Number(month) - 1];
    return name ? `${name} ${year}` : key;
  }
  return formatCell(field, key, money, labels);
}

/** A filter's value as the report's summary reads it, in the same words as its cells. */
export function filterValueLabel(
  field: ReportField | undefined,
  value: string,
  labels?: ReportLabels,
): string {
  const named = field ? labels?.[field.key]?.[value] : undefined;
  if (named) return named;
  if (field?.kind === "date") return formatCell(field, value);
  return value.toLowerCase().replace(/_/g, " ");
}

/**
 * The measure's value as people read it: exact, or `compact` for a chart's axis (K60M rather
 * than K60,000,000, page review).
 */
export function formatMeasure(
  def: ReportDefinition,
  value: number,
  money: ReportMoney = DEFAULT_CURRENCY,
  opts: { compact?: boolean } = {},
): string {
  const m = fieldOf(def.source, def.measure.field);
  if (def.measure.fn === "count" || m?.kind !== "money") return value.toLocaleString("en-GB");
  const unit = countUnit(m, money);
  const how = { compact: opts.compact ?? false };
  return unit
    ? formatCount(Math.round(value), unit, how)
    : formatMoney(value, moneyOf(money).currency, how);
}

/**
 * The report as CSV: its groups when it groups, otherwise every row (not one page). The headers
 * are in the organisation's words (`v`, page review).
 */
export function reportCsv(
  rows: readonly ReportRow[],
  def: ReportDefinition,
  currency: ReportMoney = DEFAULT_CURRENCY,
  v?: Vocabulary,
): string {
  const kept = applyFilters(rows, def, currency);
  if (def.groupBy) {
    const g = fieldOf(def.source, def.groupBy)!;
    return toCsv(
      [
        fieldLabel(def.source, g, v),
        def.measure.fn === "count" ? "Count" : `${def.measure.fn} of ${def.measure.field}`,
        "Records",
      ],
      aggregate(kept, def).map((x) => [x.label, x.value, x.count]),
    );
  }
  const columns = def.columns
    .map((c) => fieldOf(def.source, c))
    .filter((c): c is ReportField => !!c);
  return toCsv(
    columns.map((c) => fieldLabel(def.source, c, v)),
    kept.map((r) => columns.map((c) => r[c.key] ?? null)),
  );
}

/** The five reports every organisation starts with. */
export const STARTER_REPORTS: { name: string; definition: ReportDefinition }[] = [
  {
    name: "Open pipeline by stage",
    definition: {
      source: "deals",
      columns: ["name", "account", "stage", "amount", "closeDate"],
      filters: [
        { field: "stage", op: "not", value: WON_STAGE },
        { field: "stage", op: "not", value: LOST_STAGE },
      ],
      groupBy: "stage",
      measure: { fn: "sum", field: "amount" },
      view: "bar",
      pinned: false,
    },
  },
  {
    name: "Won deals by month",
    definition: {
      source: "deals",
      columns: ["name", "account", "amount", "closeDate", "owner"],
      filters: [{ field: "stage", op: "is", value: WON_STAGE }],
      groupBy: "closeDate",
      measure: { fn: "sum", field: "amount" },
      view: "line",
      pinned: false,
    },
  },
  {
    name: "Leads by source",
    definition: {
      source: "leads",
      columns: ["company", "status", "channel", "source", "createdAt"],
      filters: [],
      groupBy: "channel",
      measure: { fn: "count", field: null },
      view: "bar",
      pinned: false,
    },
  },
  {
    name: "Activities by type",
    definition: {
      source: "activities",
      columns: ["title", "type", "account", "occurredAt"],
      filters: [],
      groupBy: "type",
      measure: { fn: "count", field: null },
      view: "bar",
      pinned: false,
    },
  },
  {
    name: "Contracts ending soon",
    definition: {
      source: "contracts",
      columns: ["title", "account", "status", "annualValue", "endDate"],
      filters: [{ field: "status", op: "is", value: "SIGNED" }],
      groupBy: null,
      measure: { fn: "count", field: null },
      view: "table",
      pinned: false,
    },
  },
];
