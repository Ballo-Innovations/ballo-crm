// csv module - CSV export of the lists and CSV import of leads.
//
// Pure functions only: parse and write CSV, map rows to columns, validate import rows.

import { LeadStatus } from "@prisma/client";

import { AppError } from "@/lib/errors";
import type { AccountRow } from "@/modules/accounts/types";
import {
  type BoardCard,
  LEAD_STATUS_LABEL,
  type LeadInput,
  type LeadRow,
  leadInputSchema,
} from "@/modules/pipeline/types";
import { DEFAULT_SECTORS, type SectorOption } from "@/modules/sectors/types";

import type { LeadImportRow, LeadImportValidation } from "./types";

/** The most rows one import may hold. */
export const MAX_IMPORT_ROWS = 2000;

type Cell = string | number | boolean | null | undefined;

// ---------- Parse and write ----------

/**
 * RFC 4180 CSV to rows of cells: quoted cells may hold commas, newlines and doubled quotes;
 * CRLF or LF line ends; a leading byte order mark is dropped; blank lines are skipped.
 */
export function parseCsv(text: string): string[][] {
  const src = text.startsWith("﻿") ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  let i = 0;
  const endRow = () => {
    row.push(cell);
    if (row.length > 1 || row[0] !== "") rows.push(row);
    row = [];
    cell = "";
  };
  while (i < src.length) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i += 2;
          continue;
        }
        quoted = false;
      } else {
        cell += ch;
      }
      i += 1;
      continue;
    }
    if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      endRow();
      if (ch === "\r" && src[i + 1] === "\n") i += 1;
    } else cell += ch;
    i += 1;
  }
  if (quoted) throw new AppError("VALIDATION", "The file has a quote that is never closed.");
  if (cell !== "" || row.length) endRow();
  return rows;
}

/** Text a spreadsheet would run as a formula gets a leading apostrophe (CSV injection). */
const FORMULA_START = /^[=+\-@\t\r]/;

function writeCell(value: Cell): string {
  if (value === null || value === undefined) return "";
  let text = String(value);
  if (typeof value === "string" && FORMULA_START.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Rows to CSV text with a header, CRLF line ends, quoting only where needed. */
export function toCsv(header: readonly string[], rows: readonly Cell[][]): string {
  return [header, ...rows].map((r) => r.map(writeCell).join(",")).join("\r\n") + "\r\n";
}

/** Integer ngwee as kwacha with two decimals and no separators, for spreadsheets. */
export function kwacha(ngwee: number): string {
  const sign = ngwee < 0 ? "-" : "";
  const abs = Math.abs(Math.round(ngwee));
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

// ---------- Exports ----------

/** Lead columns an import reads, in template order; an export writes these first. */
export const LEAD_IMPORT_HEADERS = [
  "Company",
  "Contact name",
  "Email",
  "Phone",
  "Sector",
  "Source",
  "Status",
  "Notes",
] as const;

const LEAD_FIELD: Record<(typeof LEAD_IMPORT_HEADERS)[number], keyof LeadImportRow["values"]> = {
  Company: "company",
  "Contact name": "contactName",
  Email: "email",
  Phone: "phone",
  Sector: "sector",
  Source: "source",
  Status: "status",
  Notes: "notes",
};

export function leadsCsv(rows: readonly LeadRow[]): string {
  return toCsv(
    [...LEAD_IMPORT_HEADERS, "Channel", "Owner", "Created"],
    rows.map((l) => [
      l.company,
      l.contactName,
      l.email,
      l.phone,
      l.sector,
      l.source,
      l.status,
      l.notes,
      l.channel,
      l.owner,
      iso(l.createdAt),
    ]),
  );
}

export function accountsCsv(rows: readonly AccountRow[]): string {
  return toCsv(
    [
      "Name",
      "City",
      "Sector",
      "Tier",
      "Lifecycle",
      "Owner",
      "Engagement",
      "ARR (ZMW)",
      "Open pipeline (ZMW)",
    ],
    rows.map((a) => [
      a.name,
      a.city,
      a.sector,
      a.tier,
      a.lifecycle,
      a.owner,
      a.engagementScore,
      kwacha(a.arr),
      kwacha(a.pipeline),
    ]),
  );
}

export function opportunitiesCsv(
  cards: readonly BoardCard[],
  owners: ReadonlyMap<string, string>,
): string {
  return toCsv(
    [
      "Name",
      "Account",
      "Stage",
      "Amount (ZMW)",
      "Weighted (ZMW)",
      "Score",
      "Grade",
      "Owner",
      "Close date",
    ],
    cards.map((o) => [
      o.name,
      o.account,
      o.stage,
      kwacha(o.amount),
      kwacha(o.weightedValue),
      o.score,
      o.grade,
      owners.get(o.ownerId) ?? null,
      iso(o.closeDate),
    ]),
  );
}

/** The import template: the columns and one example row, with one of the organisation's sectors. */
export function leadTemplateCsv(sectors: readonly SectorOption[] = DEFAULT_SECTORS): string {
  const example = sectors.find((s) => !s.archived);
  return toCsv(LEAD_IMPORT_HEADERS, [
    [
      "Kafue Valley Foods",
      "Ruth Phiri",
      "ruth@kafuevalley.example",
      "097 712 3456",
      example?.name ?? "",
      "Trade show",
      LeadStatus.NEW,
      "Asked about fibre for three sites",
    ],
  ]);
}

// ---------- Import ----------

const norm = (s: string) => s.trim().toLowerCase();

/** A code or its label, in any case, to the code; anything else is left for zod to reject. */
function enumValue<T extends string>(raw: string, labels: Record<T, string>): string {
  const n = norm(raw);
  if (!n) return "";
  const hit = (Object.keys(labels) as T[]).find((k) => norm(k) === n || norm(labels[k]) === n);
  return hit ?? raw.trim();
}

/** Undo the export's formula guard, so an exported file imports as it was. */
const unguard = (s: string) => (/^'[=+\-@\t\r]/.test(s) ? s.slice(1) : s);

/**
 * Validates a parsed lead file (header first) with the lead form's own schema. Each row comes
 * back with its file line, its cells, its errors and, when valid, the lead to create.
 * The owner is never read from the file: the import decides it.
 */
export function validateLeadRows(
  table: readonly string[][],
  sectors: readonly SectorOption[] = DEFAULT_SECTORS,
): LeadImportValidation {
  // A sector is matched by its key or the organisation's name for it; archived ones are refused.
  const sectorLabels = Object.fromEntries(
    sectors.filter((s) => !s.archived).map((s) => [s.key, s.name]),
  );
  const [header, ...body] = table;
  if (!header) return { rows: [], error: "The file is empty." };
  const columns = new Map<keyof LeadImportRow["values"], number>();
  header.forEach((h, i) => {
    const name = LEAD_IMPORT_HEADERS.find((c) => norm(c) === norm(h));
    if (name && !columns.has(LEAD_FIELD[name])) columns.set(LEAD_FIELD[name], i);
  });
  const missing = (["Company", "Contact name"] as const).filter((c) => !columns.has(LEAD_FIELD[c]));
  if (missing.length) {
    return { rows: [], error: `The file needs these columns: ${missing.join(", ")}.` };
  }
  if (!body.length) return { rows: [], error: "The file has a header but no rows." };
  if (body.length > MAX_IMPORT_ROWS) {
    return {
      rows: [],
      error: `Import up to ${MAX_IMPORT_ROWS.toLocaleString("en")} rows at a time; this file has ${body.length.toLocaleString("en")}.`,
    };
  }

  const headerFor = new Map(LEAD_IMPORT_HEADERS.map((h) => [LEAD_FIELD[h], h as string] as const));
  const rows = body.map((cells, index): LeadImportRow => {
    const values: LeadImportRow["values"] = {};
    for (const [field, i] of columns) values[field] = unguard(cells[i] ?? "");
    const input = {
      ...values,
      sector: enumValue(values.sector ?? "", sectorLabels),
      status: enumValue(values.status ?? "", LEAD_STATUS_LABEL),
    };
    const parsed = leadInputSchema.safeParse(input);
    const line = index + 2;
    if (parsed.success && parsed.data.sector && !(parsed.data.sector in sectorLabels)) {
      return { line, values, errors: ["Sector: Pick a sector from the list."], data: null };
    }
    if (parsed.success) {
      const { ownerId: _ignored, ...data } = parsed.data;
      return { line, values, errors: [], data: data as Omit<LeadInput, "ownerId"> };
    }
    const errors = parsed.error.issues.map((issue) => {
      const field = String(issue.path[0] ?? "") as keyof LeadImportRow["values"];
      return `${headerFor.get(field) ?? field}: ${issue.message}`;
    });
    return { line, values, errors, data: null };
  });
  return { rows };
}
