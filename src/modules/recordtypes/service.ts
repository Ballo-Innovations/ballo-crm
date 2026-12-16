// recordtypes module - pure rules (E22, ADR-008): a type's address, its fields across a save,
// a record's values checked against them, and the menu item. No database here.

import { CustomFieldType } from "@prisma/client";

import type { NavItem } from "@/lib/site";
import { fieldErrors, type FieldErrors } from "@/lib/validation";
import {
  asValues,
  buildValuesSchema,
  filterOptions,
  filterParam,
  formatValue,
  keyFromLabel,
  mergeValues,
  parseValue,
  readCustomInput,
} from "@/modules/customfields/service";
import { CF_TYPE_LABEL, type CustomValues } from "@/modules/customfields/types";

import {
  LINK_KEYS,
  type FieldInput,
  type LinkKey,
  type RecordField,
  type RecordTypeNav,
} from "./types";

/** Where the record pages live: /records/<type key>. */
export const RECORDS_PATH = "/records";

export function typeHref(key: string): string {
  return `${RECORDS_PATH}/${key}`;
}

/** "Farm plots" -> "farm-plots"; a key already taken gets -2, -3... */
export function typeKeyFromName(nameMany: string, taken: ReadonlySet<string> = new Set()): string {
  const base =
    nameMany
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "records";
  let key = base;
  for (let n = 2; taken.has(key); n++) key = `${base}-${n}`;
  return key;
}

const FIELD_KEY = /^[a-z][a-z0-9_]{0,59}$/;
const TYPES = new Set<string>(Object.values(CustomFieldType));

/** A type's stored fields; anything that is not a field is left out, never thrown. */
export function parseFields(json: unknown): RecordField[] {
  if (!Array.isArray(json)) return [];
  const out: RecordField[] = [];
  for (const raw of json) {
    if (!raw || typeof raw !== "object") continue;
    const f = raw as Record<string, unknown>;
    if (typeof f.key !== "string" || !FIELD_KEY.test(f.key)) continue;
    if (typeof f.label !== "string" || !f.label.trim()) continue;
    if (typeof f.type !== "string" || !TYPES.has(f.type)) continue;
    out.push({
      key: f.key,
      label: f.label,
      type: f.type as CustomFieldType,
      options: Array.isArray(f.options)
        ? f.options.filter((o): o is string => typeof o === "string")
        : [],
      required: f.required === true,
    });
  }
  return out;
}

/** A type's stored links: known ones only, in the fixed order. */
export function parseLinks(raw: unknown): LinkKey[] {
  const sent = Array.isArray(raw) ? raw : [];
  return LINK_KEYS.filter((k) => sent.includes(k));
}

export type FieldPlan =
  | { ok: true; fields: RecordField[]; removed: string[] }
  | { ok: false; index: number; message: string };

/**
 * A type's fields after a save. A field sent with the key of one the type has keeps that key and
 * its type (renaming, reordering and new choices are fine; a new type is not, because the stored
 * values were checked against the old one). Any other field is new and gets a key from its name.
 * `removed` are the fields left out: their values are deleted from every record.
 */
export function planFields(
  existing: readonly RecordField[],
  input: readonly FieldInput[],
): FieldPlan {
  const byKey = new Map(existing.map((f) => [f.key, f]));
  const kept = new Set<string>();
  // New keys stay clear of every key the type has had in this save, removed ones included, so a
  // field deleted and re-added under the same name never picks up the old values.
  const taken = new Set(byKey.keys());
  const fields: RecordField[] = [];
  for (const [index, f] of input.entries()) {
    const before = f.key && !kept.has(f.key) ? byKey.get(f.key) : undefined;
    if (before && before.type !== f.type) {
      return {
        ok: false,
        index,
        message: `${before.label} is ${article(CF_TYPE_LABEL[before.type])} field and stays one. Add a new field instead.`,
      };
    }
    const key = before ? before.key : keyFromLabel(f.label, taken);
    taken.add(key);
    if (before) kept.add(key);
    fields.push({
      key,
      label: f.label,
      type: f.type,
      options: f.type === "SELECT" ? f.options : [],
      required: f.required,
    });
  }
  return { ok: true, fields, removed: [...byKey.keys()].filter((k) => !kept.has(k)) };
}

/** "a number", "a text", "a yes or no": the type's label, lower case, with its article. */
function article(label: string): string {
  const l = label.toLowerCase();
  return `${/^[aeiou]/.test(l) ? "an" : "a"} ${l}`;
}

export type ValuesResult = { ok: true; values: CustomValues } | { ok: false; fields: FieldErrors };

/**
 * A record's values after a save: each one named (`cf.<key>` from the form, or a `values`
 * object) is checked against its field, the others are kept, and every required field must end
 * up with a value. Stored values that no longer fit the type (a field it dropped, a choice it
 * removed) are left out instead of stopping the save.
 */
export function recordValues(
  fields: readonly RecordField[],
  raw: unknown,
  existing: unknown = {},
): ValuesResult {
  const body = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  // The same reader as the built-in records' custom fields, which names its object `customFields`.
  const { values: sent } = readCustomInput({ ...body, customFields: body.values });
  const stored = asValues(existing);
  const input: Record<string, unknown> = {};
  for (const f of fields) {
    if (Object.prototype.hasOwnProperty.call(sent, f.key)) input[f.key] = sent[f.key];
    else if (parseValue(f, stored[f.key]).ok) input[f.key] = stored[f.key];
  }
  const parsed = buildValuesSchema(
    fields.map((f) => ({ ...f, active: true })),
    { enforceRequired: true },
  ).safeParse(input);
  if (!parsed.success) return { ok: false, fields: fieldErrors(parsed.error) };
  return { ok: true, values: mergeValues({}, parsed.data) };
}

/** The fields a record list shows as columns: the first three, in the type's order. */
export function listColumns(fields: readonly RecordField[], count = 3): RecordField[] {
  return fields.slice(0, count);
}

/**
 * Page review: the list's columns for the rows it shows. A field no row has filled in (an
 * Address nobody typed) is left out and the next one is taken instead, up to `count`. With no
 * rows to look at, the first `count`, as `listColumns`.
 */
export function shownListColumns(
  fields: readonly RecordField[],
  rows: readonly { values: CustomValues }[],
  count = 3,
): RecordField[] {
  if (rows.length === 0) return listColumns(fields, count);
  return fields
    .filter((f) => rows.some((r) => formatValue(f, r.values[f.key]) !== null))
    .slice(0, count);
}

/** Whether any of these records is linked to an account, a contact or a deal. */
export function hasLinks(
  rows: readonly { account: unknown; contact: unknown; opportunity: unknown }[],
): boolean {
  return rows.some((r) => !!(r.account || r.contact || r.opportunity));
}

/** The fields a record list can be filtered by: the ones with a fixed set of answers. */
export function filterableFields(fields: readonly RecordField[]): RecordField[] {
  return fields.filter((f) => f.type === "SELECT" || f.type === "BOOLEAN");
}

/** What a record list is filtered by: field key to the values picked (any of them). */
export type RecordFilter = Record<string, string[]>;

/** The filters in a list's URL (`cf.<key>=a,b`): known fields and known values only. */
export function parseRecordFilter(
  raw: Record<string, string | string[] | undefined>,
  fields: readonly RecordField[],
): RecordFilter {
  const out: RecordFilter = {};
  for (const f of filterableFields(fields)) {
    const v = raw[filterParam(f.key)];
    const sent = (Array.isArray(v) ? v.join(",") : (v ?? "")).split(",");
    const allowed = new Set(filterOptions(f).map((o) => o.value));
    const picked = [...new Set(sent.filter((x) => allowed.has(x)))];
    if (picked.length) out[f.key] = picked;
  }
  return out;
}

/** A record list's state back in its URL; the first page and an empty search are left out. */
export function recordListQuery(p: { q?: string; page?: number; filter?: RecordFilter }): string {
  const out = new URLSearchParams();
  if (p.q?.trim()) out.set("q", p.q.trim());
  for (const [k, v] of Object.entries(p.filter ?? {})) {
    if (v.length) out.set(filterParam(k), v.join(","));
  }
  if (p.page && p.page > 1) out.set("page", String(p.page));
  return out.toString();
}

/**
 * The menu item for an organisation's own record types, or null when it has none. One type
 * names the item itself ("Policies"); several sit as tabs under "Records".
 */
export function recordsNavItem(types: readonly RecordTypeNav[]): NavItem | null {
  if (!types.length) return null;
  return {
    title: types.length === 1 ? types[0]!.nameMany : "Records",
    href: RECORDS_PATH,
    epic: "E22",
    spec: "docs/02-architecture/adr/ADR-008-record-types.md",
    summary: "The organisation's own record types and their records.",
    tabs: types.map((t) => ({ title: t.nameMany, href: typeHref(t.key) })),
  };
}
