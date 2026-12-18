// assist module - the report builder in words (design system, "AI input modes on forms": Ask in
// words and Chat and refine). Pure: a sentence -> a report definition, or a change to the one on
// screen. Rules are tables, not scattered ifs; anything not understood is left as it was.

import type { Vocabulary } from "@/modules/industry/types";
import { SOURCE_NOUN, fieldLabel, sourceLabel } from "@/modules/reports/service";
import {
  REPORT_SOURCES,
  SOURCE_FIELDS,
  SOURCE_LABEL,
  type ReportDefinition,
  type ReportField,
  type ReportSource,
} from "@/modules/reports/types";

/** Words that name each source, most specific first. */
const SOURCE_WORDS: [ReportSource, RegExp][] = [
  ["quotes", /\bquot(e|es|ation|ations)\b/i],
  ["contracts", /\b(contracts?|renewals?)\b/i],
  ["activities", /\b(activit(y|ies)|meetings?|demos?|engagements?|calls?|emails?)\b/i],
  ["leads", /\b(leads?|prospects?)\b/i],
  ["deals", /\b(deals?|opportunit(y|ies)|pipeline|won|lost)\b/i],
  ["accounts", /\b(accounts?|customers?|clients?|companies)\b/i],
];

const escape = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The organisation's own nouns for a source, many first ("enquiries|enquiry"), or null. */
function ownNouns(source: ReportSource, v: Vocabulary | undefined): string | null {
  const noun = SOURCE_NOUN[source];
  if (!v || !noun) return null;
  return [v.nouns[noun].many, v.nouns[noun].one].map((w) => escape(w.trim())).join("|");
}

/**
 * The words that name each source, in the same order: the standard ones and, with the
 * organisation's vocabulary, its own nouns too, so a school asks about "enquiries" and
 * "admissions" (page review).
 */
function sourceWords(v: Vocabulary | undefined): [ReportSource, RegExp][] {
  return SOURCE_WORDS.map(([source, re]) => {
    const own = ownNouns(source, v);
    return [source, own ? new RegExp(`${re.source}|\\b(?:${own})\\b`, "i") : re];
  });
}

/** A request that starts by naming a source ("show leads", "now enquiries"): it switches to it. */
const SWITCH_START = String.raw`^\s*(show|now|switch|instead|make it|what about)?\s*\w*\s*`;
const SWITCH_WORDS = new RegExp(
  `${SWITCH_START}(leads?|deals?|accounts?|activit|contracts?|quot|opportunit|customers?|prospects?)`,
  "i",
);

/** Other words for a field, by key. */
const FIELD_ALIASES: Record<string, RegExp> = {
  owner: /\b(owners?|reps?|salespe(rson|ople)|sellers?|who owns)\b/i,
  stage: /\bstages?\b/i,
  sector: /\b(sectors?|industr(y|ies))\b/i,
  channel: /\b(channels?|came in via|where they came from)\b/i,
  account: /\b(accounts?|customers?|clients?)\b/i,
  type: /\b(types?|kinds?)\b/i,
  closeDate: /\b(close dates?|closing (month|date)|close month)\b/i,
  createdAt: /\b(created|month|monthly)\b/i,
  occurredAt: /\b(when|month|monthly|week)\b/i,
  amount: /\b(amounts?|values?|worth|revenue|size)\b/i,
  weightedValue: /\bweighted\b/i,
  annualValue: /\b(annual value|values?|worth|revenue)\b/i,
  total: /\b(totals?|values?|worth)\b/i,
  engagementScore: /\bengagement( score)?\b/i,
  score: /\bscores?\b/i,
  city: /\b(cit(y|ies)|towns?)\b/i,
  status: /\bstatus(es)?\b/i,
  grade: /\bgrades?\b/i,
  tier: /\btiers?\b/i,
  lifecycle: /\blifecycle\b/i,
};

const MEASURE_WORDS: [ReportDefinition["measure"]["fn"], RegExp][] = [
  ["avg", /\b(average|avg|mean|typical)\b/i],
  ["sum", /\b(total|sum|how much|value|worth|revenue)\b/i],
  ["count", /\b(how many|count|number of)\b/i],
];

const VIEW_WORDS: [ReportDefinition["view"], RegExp][] = [
  ["line", /\b(line|trend|over time)\b/i],
  ["bar", /\b(bar|chart|graph)\b/i],
  ["table", /\b(table|list|rows)\b/i],
];

export type WordsResult = {
  definition: ReportDefinition;
  /** What was read, in plain words, for the reply. */
  understood: string[];
  /** True when nothing in the text changed the definition. */
  unchanged: boolean;
  /** E21-08: set when the question is not one a report can answer; the reply to show. */
  cannot?: string;
};

const FUTURE = /\b(will|going to|predict|forecast|next (year|month|quarter|week)|expect)\b/i;
export const CANNOT_ANSWER =
  'I can\'t answer that from your records. Ask about leads, deals, accounts, activities, contracts or quotes, like "won deals by owner".';

/** CANNOT_ANSWER in the organisation's words, when they are known. */
function cannotAnswer(v: Vocabulary | undefined): string {
  if (!v) return CANNOT_ANSWER;
  const many = (s: ReportSource) => sourceLabel(s, v).toLowerCase();
  return `I can't answer that from your records. Ask about your ${many("leads")}, ${many("deals")}, ${many("accounts")} or ${many("activities")}, like "won ${many("deals")} by owner".`;
}
export const FUTURE_ANSWER =
  "Reports show what is already in your records. For what is likely to happen, see the Forecast tab.";

/** Whether the text names a field: an alias, its label, or `also`, its label in the organisation's words. */
function fieldMatches(f: ReportField, text: string, also?: string): boolean {
  const alias = FIELD_ALIASES[f.key];
  if (alias?.test(text)) return true;
  return [f.label, also].some(
    (l) => !!l && new RegExp(`\\b${escape(l.toLowerCase())}s?\\b`, "i").test(text),
  );
}

/** "2.1m", "500k", "1,200,000" -> the number, in main units. */
function amount(raw: string): number | null {
  const m = /(\d[\d,]*(?:\.\d+)?)\s*(k|m|million|thousand)?/i.exec(raw);
  if (!m) return null;
  const n = Number(m[1]!.replace(/,/g, ""));
  if (!Number.isFinite(n)) return null;
  const u = (m[2] ?? "").toLowerCase();
  return Math.round(
    n * (u.startsWith("m") ? 1_000_000 : u === "k" || u === "thousand" ? 1_000 : 1),
  );
}

const label = (v: string) => v.toLowerCase().replace(/_/g, " ");

/**
 * Reads a request into a report definition. With `base`, the text refines it (Chat and refine):
 * only what the text mentions changes. Without, it starts a fresh report on the source it names.
 * With the organisation's vocabulary (`v`) it also reads the organisation's own nouns ("how many
 * enquiries per month", "admissions by family") and says what it read in them (page review).
 */
export function reportFromWords(
  text: string,
  base: ReportDefinition | null,
  v?: Vocabulary,
): WordsResult {
  const t = ` ${text.trim()} `;
  const understood: string[] = [];
  const words = sourceWords(v);

  const named = words.find(([, re]) => re.test(t))?.[0];
  // "accounts by owner" names deals' account field too; a refinement keeps its source unless the
  // text names a different one at the start.
  const own = REPORT_SOURCES.map((s) => ownNouns(s, v))
    .filter(Boolean)
    .join("|");
  const switching =
    named &&
    (!base ||
      (named !== base.source &&
        (SWITCH_WORDS.test(t) ||
          (!!own && new RegExp(`${SWITCH_START}(?:${own})\\b`, "i").test(t)))));
  const source: ReportSource = switching ? named! : (base?.source ?? named ?? "deals");
  const fields = SOURCE_FIELDS[source];
  /** A field's name in the organisation's words, for what was read. */
  const name = (f: ReportField) => fieldLabel(source, f, v).toLowerCase();
  const fresh = !base || source !== base.source;

  const def: ReportDefinition = fresh
    ? {
        source,
        columns: fields.slice(0, 5).map((f) => f.key),
        filters: [],
        groupBy: null,
        measure: { fn: "count", field: null },
        view: "table",
        pinned: base?.pinned ?? false,
      }
    : { ...base!, filters: [...base!.filters], columns: [...base!.columns] };
  if (fresh) understood.push(`about ${sourceLabel(source, v).toLowerCase()}`);

  // Remove words.
  if (/\b(clear|remove|drop|no)\b.*\bfilters?\b|\ball of them\b|\beverything\b/i.test(t)) {
    if (def.filters.length) understood.push("no filters");
    def.filters = [];
  }
  if (/\b(no|without|remove|drop|ungroup)\b.*\b(group|grouping)\b|\bungroup/i.test(t)) {
    def.groupBy = null;
    def.view = "table";
    understood.push("no grouping");
  }

  // Group by: "by X" or "per X".
  const groupable = fields.filter((f) => f.kind !== "number" && f.kind !== "money");
  const byText = /\b(?:by|per|for each|split by|grouped by|broken down by)\s+([a-z' ]{2,40})/i.exec(
    t,
  )?.[1];
  if (byText) {
    const g = groupable.find((f) => fieldMatches(f, ` ${byText} `, fieldLabel(source, f, v)));
    if (g) {
      def.groupBy = g.key;
      understood.push(`grouped by ${name(g)}${g.kind === "date" ? " (month)" : ""}`);
    }
  }

  // Measure.
  const measurable = fields.filter((f) => f.kind === "number" || f.kind === "money");
  const fn = MEASURE_WORDS.find(([, re]) => re.test(t))?.[0];
  if (fn === "count") {
    def.measure = { fn: "count", field: null };
    understood.push("counting records");
  } else if (fn && measurable.length) {
    const named = measurable.filter((f) => fieldMatches(f, t));
    const field =
      named.find((f) => f.key === "weightedValue" && /weighted/i.test(t)) ??
      named.find((f) => f.key !== "weightedValue") ??
      named[0] ??
      measurable.find((f) => f.kind === "money") ??
      measurable[0]!;
    def.measure = { fn, field: field.key };
    understood.push(`${fn === "avg" ? "average" : "total"} ${name(field)}`);
  }

  // Filters on choices: "qualified leads", "gold deals", "strategic accounts".
  const sourceWord = words.find(([s]) => s === source)?.[1];
  const forChoices = sourceWord ? t.replace(new RegExp(sourceWord.source, "gi"), " ") : t;
  for (const f of fields) {
    if (f.kind !== "enum" || !f.values) continue;
    const negate = (v: string) =>
      new RegExp(`\\b(not|except|excluding|without)\\s+${label(v)}\\b`, "i").test(forChoices);
    const hit = f.values.find((v) => new RegExp(`\\b${label(v)}\\b`, "i").test(forChoices));
    if (!hit) continue;
    const op = negate(hit) ? "not" : "is";
    def.filters = def.filters.filter((x) => x.field !== f.key);
    def.filters.push({ field: f.key, op, value: hit });
    understood.push(`${name(f)} ${op === "not" ? "is not" : "is"} ${label(hit)}`);
  }

  // Filters on money or numbers: "over 1m", "under 500k", "at least 50".
  const cmp =
    /\b(over|above|more than|at least|bigger than|greater than|under|below|less than|at most|smaller than)\s+(?:k\s*|zmw\s*)?(\d[\d,.]*\s*(?:k|m|million|thousand)?)/i.exec(
      t,
    );
  if (cmp && measurable.length) {
    const n = amount(cmp[2]!);
    const field =
      measurable.find((f) => fieldMatches(f, t) && f.key !== "weightedValue") ??
      measurable.find((f) => f.kind === "money") ??
      measurable[0]!;
    if (n !== null) {
      const op = /over|above|more|least|bigger|greater/i.test(cmp[1]!) ? "gte" : "lte";
      def.filters = def.filters.filter((x) => !(x.field === field.key && x.op === op));
      def.filters.push({ field: field.key, op, value: String(n) });
      understood.push(
        `${name(field)} ${op === "gte" ? "at least" : "at most"} ${n.toLocaleString("en-ZM")}`,
      );
    }
  }

  // Text filters: "owned by Natasha", "in Kitwe", "in the mining sector".
  const owner = /\b(?:owned by|belonging to|for rep|of rep)\s+([A-Z][a-z]+(?:\s[A-Z][a-z]+)?)/.exec(
    t,
  )?.[1];
  if (owner && fields.some((f) => f.key === "owner")) {
    def.filters = def.filters.filter((x) => x.field !== "owner");
    def.filters.push({ field: "owner", op: "contains", value: owner });
    understood.push(`owner contains ${owner}`);
  }
  const sector = /\bin (?:the )?([a-z][a-z &]{2,30}?) sector\b/i.exec(t)?.[1];
  if (sector && fields.some((f) => f.key === "sector")) {
    def.filters = def.filters.filter((x) => x.field !== "sector");
    def.filters.push({ field: "sector", op: "contains", value: sector.trim() });
    understood.push(`sector contains ${sector.trim()}`);
  }
  const city = /\bin ([A-Z][a-z]+)\b(?! sector)/.exec(t)?.[1];
  if (city && !sector && fields.some((f) => f.key === "city")) {
    def.filters = def.filters.filter((x) => x.field !== "city");
    def.filters.push({ field: "city", op: "contains", value: city });
    understood.push(`city contains ${city}`);
  }

  // Columns: "show/add/with X", "remove/hide X" (table without a group).
  for (const f of fields) {
    const pattern = `(?:${f.label.toLowerCase()}|${FIELD_ALIASES[f.key]?.source ?? f.key})`;
    if (
      new RegExp(`\\b(remove|hide|drop|without)\\b[^.]*?${pattern}`, "i").test(t) &&
      def.columns.includes(f.key) &&
      def.columns.length > 1
    ) {
      def.columns = def.columns.filter((c) => c !== f.key);
      understood.push(`without the ${name(f)} column`);
    } else if (
      new RegExp(
        `\\b(add|include|with|show)\\b[^.]*?\\b${f.label.toLowerCase()}\\b\\s*(column)?`,
        "i",
      ).test(t) &&
      !def.columns.includes(f.key) &&
      !def.groupBy &&
      /\b(add|include|column)\b/i.test(t)
    ) {
      def.columns = fields
        .map((x) => x.key)
        .filter((k) => k === f.key || def.columns.includes(k))
        .slice(0, 12);
      understood.push(`with the ${name(f)} column`);
    }
  }

  // View.
  const view = VIEW_WORDS.find(([, re]) => re.test(t))?.[0];
  if (view && (view === "table" || def.groupBy)) {
    def.view = view;
    if (view !== "table") understood.push(`as a ${view} chart`);
  } else if (def.groupBy && def.view === "table" && byText) {
    const g = fields.find((f) => f.key === def.groupBy);
    def.view = g?.kind === "date" ? "line" : "bar";
  }
  if (!def.groupBy) def.view = "table";

  const unchanged = !!base && JSON.stringify(def) === JSON.stringify(base);
  if (!base) {
    if (FUTURE.test(t)) return { definition: def, understood, unchanged, cannot: FUTURE_ANSWER };
    // Only the default "about deals" was read: nothing in the question is in the records.
    if (!named && understood.length <= 1) {
      return { definition: def, understood, unchanged, cannot: cannotAnswer(v) };
    }
  }
  return { definition: def, understood, unchanged };
}

/** What Brutus read from a report request (assist `report.ts`), already checked against the text. */
export type ReportAi = {
  source?: ReportSource;
  groupBy?: string;
  measure?: "count" | "sum" | "avg";
  measureField?: string;
  view?: "table" | "bar" | "line";
  /** "field=VALUE" for choice filters, for example "grade=GOLD". */
  choices?: string[];
  atLeast?: number;
  atMost?: number;
};

/**
 * Brutus's reading laid over the rules' result: what Brutus read wins where it fits the source,
 * the rest stays as the rules (or the report on screen) had it, said in the organisation's words
 * (`v`). Pure; the caller checks the result.
 */
export function applyReportAi(
  rules: WordsResult,
  ai: ReportAi,
  base: ReportDefinition | null,
  vocabulary?: Vocabulary,
): WordsResult {
  const understood = [...rules.understood];
  let def: ReportDefinition = { ...rules.definition, filters: [...rules.definition.filters] };
  if (
    ai.source &&
    ai.source !== def.source &&
    (!base || ai.source !== base.source || !rules.understood.length)
  ) {
    const fresh = reportFromWords(SOURCE_LABEL[ai.source], null).definition;
    def = { ...fresh, pinned: def.pinned };
    understood.unshift(`about ${sourceLabel(ai.source, vocabulary).toLowerCase()}`);
  }
  const fields = SOURCE_FIELDS[def.source];
  const field = (k?: string) => (k ? fields.find((f) => f.key === k) : undefined);
  const g = field(ai.groupBy);
  if (g && g.kind !== "number" && g.kind !== "money" && def.groupBy !== g.key) {
    def.groupBy = g.key;
    understood.push(`grouped by ${fieldLabel(def.source, g, vocabulary).toLowerCase()}`);
    if (def.view === "table") def.view = g.kind === "date" ? "line" : "bar";
  }
  if (ai.measure === "count") def.measure = { fn: "count", field: null };
  else if (ai.measure) {
    const m =
      field(ai.measureField) ??
      field(def.measure.field ?? undefined) ??
      fields.find((f) => f.kind === "money");
    if (m && (m.kind === "money" || m.kind === "number"))
      def.measure = { fn: ai.measure, field: m.key };
  }
  for (const c of ai.choices ?? []) {
    const [k, v] = c.split("=");
    const f = field(k);
    if (!f || f.kind !== "enum" || !v || !f.values?.includes(v)) continue;
    if (def.filters.some((x) => x.field === f.key && x.value === v)) continue;
    def.filters = [
      ...def.filters.filter((x) => x.field !== f.key),
      { field: f.key, op: "is", value: v },
    ];
    understood.push(
      `${fieldLabel(def.source, f, vocabulary).toLowerCase()} is ${v.toLowerCase().replace(/_/g, " ")}`,
    );
  }
  const money =
    fields.find((f) => f.key === def.measure.field) ?? fields.find((f) => f.kind === "money");
  for (const [n, op] of [
    [ai.atLeast, "gte"],
    [ai.atMost, "lte"],
  ] as const) {
    if (n === undefined || !money || def.filters.some((x) => x.op === op)) continue;
    def.filters.push({ field: money.key, op, value: String(n) });
  }
  if (ai.view && (ai.view === "table" || def.groupBy)) def.view = ai.view;
  if (!def.groupBy) def.view = "table";
  const unchanged = !!base && JSON.stringify(def) === JSON.stringify(base);
  return { definition: def, understood: [...new Set(understood)], unchanged };
}

/** Every groupable key, measurable key and "field=VALUE" choice across the sources, for Brutus. */
export function reportVocabulary() {
  const all = Object.values(SOURCE_FIELDS).flat();
  const uniq = (xs: string[]) => [...new Set(xs)];
  return {
    groupBy: uniq(all.filter((f) => f.kind !== "number" && f.kind !== "money").map((f) => f.key)),
    measureField: uniq(
      all.filter((f) => f.kind === "number" || f.kind === "money").map((f) => f.key),
    ),
    choices: uniq(
      all.flatMap((f) => (f.kind === "enum" ? (f.values ?? []).map((v) => `${f.key}=${v}`) : [])),
    ),
  };
}
