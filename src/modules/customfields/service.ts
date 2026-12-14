// customfields module - pure rules (E18-03): field keys, the value schema built from the
// definitions, merging values into a record, display, and list filters. No database here.

import { z } from "zod";

import { formatDate } from "@/lib/dates";

import {
  BLANK,
  HAS_VALUE,
  TEXT_MAX,
  type CustomFilter,
  type CustomValue,
  type CustomValues,
  type FieldDef,
} from "./types";

/** The form posts a field's value as `cf.<key>`. */
export const FORM_PREFIX = "cf.";

/** "Region (Zambia)" -> "region_zambia"; a key already taken gets _2, _3... */
export function keyFromLabel(label: string, taken: ReadonlySet<string> = new Set()): string {
  let base = label
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40);
  if (!base) base = "field";
  if (/^[0-9]/.test(base)) base = `f_${base}`;
  let key = base;
  for (let n = 2; taken.has(key); n++) key = `${base}_${n}`;
  return key;
}

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Parses one value for a field. Blank ("", null, undefined) is null: the value is cleared. */
export function parseValue(
  def: Pick<FieldDef, "type" | "options" | "label">,
  raw: unknown,
): { ok: true; value: CustomValue | null } | { ok: false; message: string } {
  if (raw === undefined || raw === null) return { ok: true, value: null };
  if (typeof raw === "string" && raw.trim() === "") return { ok: true, value: null };
  switch (def.type) {
    case "TEXT": {
      if (typeof raw !== "string" && typeof raw !== "number") {
        return { ok: false, message: `Enter text for ${def.label}.` };
      }
      const s = String(raw).trim();
      return s.length > TEXT_MAX
        ? { ok: false, message: `Keep ${def.label} under ${TEXT_MAX} characters.` }
        : { ok: true, value: s };
    }
    case "NUMBER": {
      const n =
        typeof raw === "number"
          ? raw
          : typeof raw === "string"
            ? Number(raw.replace(/[\s,]/g, ""))
            : NaN;
      return Number.isFinite(n)
        ? { ok: true, value: n }
        : { ok: false, message: `Enter a number for ${def.label}.` };
    }
    case "DATE": {
      const m = typeof raw === "string" ? DATE_RE.exec(raw.trim()) : null;
      if (m) {
        const d = new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!));
        if (d.getUTCMonth() === +m[2]! - 1 && d.getUTCDate() === +m[3]!) {
          return { ok: true, value: raw.toString().trim() };
        }
      }
      return { ok: false, message: `Enter ${def.label} as a date (YYYY-MM-DD).` };
    }
    case "SELECT": {
      const s = String(raw).trim();
      const hit = def.options.find((o) => o.toLowerCase() === s.toLowerCase());
      return hit
        ? { ok: true, value: hit }
        : { ok: false, message: `Pick one of the ${def.label} choices.` };
    }
    case "BOOLEAN": {
      if (raw === true || raw === false) return { ok: true, value: raw };
      const s = String(raw).trim().toLowerCase();
      if (["yes", "true", "on", "1", "y"].includes(s)) return { ok: true, value: true };
      if (["no", "false", "off", "0", "n"].includes(s)) return { ok: true, value: false };
      return { ok: false, message: `Answer ${def.label} with yes or no.` };
    }
  }
}

/**
 * The zod schema for a record's custom values, built from the organisation's active fields.
 * Input keys are field keys; the output is the values to store (null clears one). A required
 * field is checked only when `enforceRequired` is set: on create, and when the record is saved
 * from its form. A field added later does not stop other changes to an older record.
 */
export function buildValuesSchema(
  defs: readonly Pick<FieldDef, "key" | "label" | "type" | "options" | "required" | "active">[],
  opts: { enforceRequired: boolean },
): z.ZodType<Record<string, CustomValue | null>, Record<string, unknown>> {
  const active = defs.filter((d) => d.active);
  return z.record(z.string(), z.unknown()).transform((input, ctx) => {
    const out: Record<string, CustomValue | null> = {};
    for (const def of active) {
      const present = Object.prototype.hasOwnProperty.call(input, def.key);
      const parsed = parseValue(def, input[def.key]);
      if (!parsed.ok) {
        ctx.addIssue({
          code: "custom",
          path: [`${FORM_PREFIX}${def.key}`],
          message: parsed.message,
        });
        continue;
      }
      if (opts.enforceRequired && def.required && parsed.value === null) {
        ctx.addIssue({
          code: "custom",
          path: [`${FORM_PREFIX}${def.key}`],
          message: `Enter ${def.label}.`,
        });
        continue;
      }
      if (present) out[def.key] = parsed.value;
    }
    return out;
  });
}

/**
 * The custom values in a save: a `customFields` object (the API) and `cf.<key>` entries (the
 * forms). `provided` is false when the save names none, so nothing changes.
 */
export function readCustomInput(raw: unknown): {
  provided: boolean;
  values: Record<string, unknown>;
} {
  if (!raw || typeof raw !== "object") return { provided: false, values: {} };
  const obj = raw as Record<string, unknown>;
  const values: Record<string, unknown> = {};
  let provided = false;
  if (
    obj.customFields &&
    typeof obj.customFields === "object" &&
    !Array.isArray(obj.customFields)
  ) {
    Object.assign(values, obj.customFields as Record<string, unknown>);
    provided = true;
  }
  for (const [k, v] of Object.entries(obj)) {
    if (k.startsWith(FORM_PREFIX)) {
      values[k.slice(FORM_PREFIX.length)] = v;
      provided = true;
    }
  }
  return { provided, values };
}

/** A parsed record body without `customFields`, which is stored only after its own check. */
export function withoutCustom<T extends { customFields?: unknown }>(v: T): Omit<T, "customFields"> {
  const rest: Partial<T> = { ...v };
  delete rest.customFields;
  return rest as Omit<T, "customFields">;
}

/** The record's values after a save: null removes a value; fields not named are kept. */
export function mergeValues(
  existing: unknown,
  changes: Readonly<Record<string, CustomValue | null>>,
): CustomValues {
  const out: CustomValues = { ...asValues(existing) };
  for (const [k, v] of Object.entries(changes)) {
    if (v === null) delete out[k];
    else out[k] = v;
  }
  return out;
}

/** A record's stored JSON as values; anything else is treated as none. */
export function asValues(json: unknown): CustomValues {
  if (!json || typeof json !== "object" || Array.isArray(json)) return {};
  const out: CustomValues = {};
  for (const [k, v] of Object.entries(json as Record<string, unknown>)) {
    if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") out[k] = v;
  }
  return out;
}

/** A value as people read it: "12,500", "3 Dec 2026", "Yes". Blank is null. */
export function formatValue(
  def: Pick<FieldDef, "type">,
  v: CustomValue | undefined | null,
): string | null {
  if (v === undefined || v === null || v === "") return null;
  switch (def.type) {
    case "NUMBER":
      return typeof v === "number"
        ? v.toLocaleString("en-GB", { maximumFractionDigits: 2 })
        : String(v);
    case "DATE":
      return typeof v === "string" && DATE_RE.test(v) ? formatDate(`${v}T12:00:00Z`) : String(v);
    case "BOOLEAN":
      return v === true ? "Yes" : v === false ? "No" : String(v);
    default:
      return String(v);
  }
}

/** A value as the form's input holds it: dates and numbers as typed, yes/no as "yes"/"no". */
export function inputValue(def: Pick<FieldDef, "type">, v: CustomValue | undefined): string {
  if (v === undefined) return "";
  if (def.type === "BOOLEAN") return v === true ? "yes" : v === false ? "no" : "";
  return String(v);
}

/** A value in a CSV cell: as typed in, so an export can be imported again. */
export function csvValue(def: Pick<FieldDef, "type">, v: CustomValue | undefined): string {
  return inputValue(def, v);
}

/** The filter choices for a field in a record list. */
export function filterOptions(
  def: Pick<FieldDef, "type" | "options">,
): { value: string; label: string }[] {
  switch (def.type) {
    case "SELECT":
      return [
        ...def.options.map((o) => ({ value: o, label: o })),
        { value: BLANK, label: "Blank" },
      ];
    case "BOOLEAN":
      return [
        { value: "yes", label: "Yes" },
        { value: "no", label: "No" },
        { value: BLANK, label: "Blank" },
      ];
    default:
      return [
        { value: HAS_VALUE, label: "Has a value" },
        { value: BLANK, label: "Blank" },
      ];
  }
}

/** Whether a record's value passes the values picked for one field (any of them). */
export function valueMatches(
  def: Pick<FieldDef, "type" | "options">,
  value: CustomValue | undefined,
  picked: readonly string[],
): boolean {
  if (!picked.length) return true;
  const blank = value === undefined || value === null || value === "";
  return picked.some((p) => {
    if (p === BLANK) return blank;
    if (p === HAS_VALUE) return !blank;
    if (def.type === "BOOLEAN")
      return (p === "yes" && value === true) || (p === "no" && value === false);
    return !blank && String(value) === p;
  });
}

/** The URL param for a field's filter: `cf.<key>=a,b`. */
export function filterParam(key: string): string {
  return `${FORM_PREFIX}${key}`;
}

/** The custom filters in a list's URL, only for active fields and known values. */
export function parseCustomFilter(
  raw: Record<string, string | string[] | undefined>,
  defs: readonly FieldDef[],
): CustomFilter {
  const out: CustomFilter = {};
  for (const def of defs.filter((d) => d.active)) {
    const v = raw[filterParam(def.key)];
    const s = Array.isArray(v) ? v.join(",") : v;
    if (!s) continue;
    const allowed = new Set(filterOptions(def).map((o) => o.value));
    const picked = s.split(",").filter((x) => allowed.has(x));
    if (picked.length) out[def.key] = [...new Set(picked)];
  }
  return out;
}

export function customFilterToQuery(filter: CustomFilter): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(filter)) if (v.length) out[filterParam(k)] = v.join(",");
  return out;
}

/** Custom columns shown in a list: `cols=a,b`, only active fields, in the fields' order. */
export function parseColumns(
  raw: string | string[] | undefined,
  defs: readonly FieldDef[],
): string[] {
  const s = Array.isArray(raw) ? raw.join(",") : (raw ?? "");
  const wanted = new Set(s.split(",").filter(Boolean));
  return defs.filter((d) => d.active && wanted.has(d.key)).map((d) => d.key);
}

/** Fields in the order an admin set, then by name. */
export function sortDefs<T extends Pick<FieldDef, "order" | "label">>(defs: readonly T[]): T[] {
  return [...defs].sort((a, b) => a.order - b.order || a.label.localeCompare(b.label));
}

type Raw = Record<string, string | string[] | undefined>;

/** A record list's custom field state: filters and extra columns, only set when used. */
export type CustomListParams = {
  /** `cf.<key>=a,b` in the URL; checked against the organisation's fields by the list. */
  cf?: Record<string, string[]>;
  /** `cols=a,b`: custom fields shown as columns. */
  cols?: string[];
};

/** The custom filter and column params in a list's URL, kept as written; unused ones left out. */
export function customParams(raw: Raw): CustomListParams {
  const cf: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (!k.startsWith(FORM_PREFIX) || k.length > 50) continue;
    const values = (Array.isArray(v) ? v.join(",") : (v ?? "")).split(",").filter(Boolean);
    if (values.length) cf[k.slice(FORM_PREFIX.length)] = [...new Set(values)].slice(0, 40);
  }
  const rawCols = Array.isArray(raw.cols) ? raw.cols[0] : raw.cols;
  const cols = (rawCols ?? "").split(",").filter(Boolean).slice(0, 20);
  return { ...(Object.keys(cf).length ? { cf } : {}), ...(cols.length ? { cols } : {}) };
}

/** The custom params back in the URL. */
export function customParamsToQuery(p: CustomListParams): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(p.cf ?? {})) if (v.length) out[filterParam(k)] = v.join(",");
  if (p.cols?.length) out.cols = p.cols.join(",");
  return out;
}
