// contracts module - Templates, PDF, e-sign, renewals.
// Owner: Dev C | Epic: E7 (docs/04-delivery/03-tickets.csv)
//
// Pure business logic - no DB access, no I/O. Unit tests live next to this file
// (`service.test.ts`).

import type { ContractStatus } from "@prisma/client";

import { formatDate } from "@/lib/dates";
import { formatZMW } from "@/lib/money";

import { MERGE_FIELD_DEFS, type MergeFieldDef, type MergeValues, type RenewalMark } from "./types";

const DAY_MS = 86_400_000;

// ---------- Merge fields (E7-01) ----------

/** `{{ name }}`: letters, digits and underscores, spaces inside the braces allowed. */
const FIELD = /\{\{\s*([A-Za-z][A-Za-z0-9_]*)\s*\}\}/g;
/** Anything still shaped like a merge field after filling, valid name or not. */
const UNRESOLVED = /\{\{[^{}]*\}\}/g;

/** The merge fields a template uses, once each, in the order they first appear. */
export function extractMergeFields(body: string): string[] {
  const seen = new Set<string>();
  for (const m of body.matchAll(FIELD)) seen.add(m[1]!);
  return [...seen];
}

/**
 * Fills a template's merge fields. A field without a value (missing or blank) stays as
 * `{{name}}` and is listed in `missing`, so a caller can refuse to save or show it.
 */
export function fillTemplate(
  body: string,
  values: Readonly<Record<string, string | undefined>>,
): { text: string; missing: string[] } {
  const missing = new Set<string>();
  const text = body.replace(FIELD, (whole, name: string) => {
    const value = values[name]?.trim();
    if (!value) {
      missing.add(name);
      return whole;
    }
    return value;
  });
  return { text, missing: [...missing] };
}

/** Every `{{ ... }}` left in a text (TC-60: a preview must have none). */
export function unresolvedFields(text: string): string[] {
  return [...new Set(text.match(UNRESOLVED) ?? [])];
}

/** How a field is labelled and typed in the form; unknown fields are free text. */
export function fieldDef(name: string): MergeFieldDef {
  return (
    MERGE_FIELD_DEFS[name] ?? {
      label: name
        .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
        .replace(/_/g, " ")
        .replace(/^./, (c) => c.toUpperCase()),
      kind: "text",
    }
  );
}

/** "250,000" or "K 250 000.50" -> 25000000 ngwee; null when it is not a positive amount. */
export function parseKwacha(input: string): number | null {
  const cleaned = input.replace(/[\s,]/g, "").replace(/^(ZMW|K)/i, "");
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const ngwee = Math.round(Number(cleaned) * 100);
  return ngwee > 0 && Number.isSafeInteger(ngwee) ? ngwee : null;
}

/** "2027-01-31" -> that UTC midnight, or null for anything else (including 2027-02-30). */
export function parseIsoDate(input: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input)) return null;
  const d = new Date(`${input}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== input ? null : d;
}

/** "2027-01-31" for a Date, in UTC. */
export function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/**
 * Checks the merge form: every field the template uses is required, money and dates must
 * parse, and the end date comes after the start. Returns field errors (empty when valid).
 */
export function validateMergeValues(
  fields: readonly string[],
  values: Readonly<Record<string, string | undefined>>,
): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const name of fields) {
    const value = values[name]?.trim() ?? "";
    const def = fieldDef(name);
    if (!value) errors[name] = `Enter the ${def.label.toLowerCase()}.`;
    else if (def.kind === "money" && parseKwacha(value) === null) {
      errors[name] = "Enter an amount in kwacha, for example 250,000.";
    } else if (def.kind === "date" && parseIsoDate(value) === null) {
      errors[name] = "Pick a date.";
    }
  }
  const start = parseIsoDate(values.startDate ?? "");
  const end = parseIsoDate(values.endDate ?? "");
  if (start && end && end <= start && !errors.endDate) {
    errors.endDate = "The end date must be after the start date.";
  }
  return errors;
}

/** What the contract text shows for each value: money as ZMW, dates as "31 Jan 2027". */
export function displayValues(values: MergeValues): MergeValues {
  const out: MergeValues = {};
  for (const [name, raw] of Object.entries(values)) {
    const value = raw.trim();
    const kind = fieldDef(name).kind;
    const ngwee = kind === "money" ? parseKwacha(value) : null;
    const date = kind === "date" ? parseIsoDate(value) : null;
    out[name] = ngwee !== null ? formatZMW(ngwee) : date ? formatDate(date) : value;
  }
  return out;
}

/** The contract text for a template and the form values, formatted for reading. */
export function renderContract(body: string, values: MergeValues) {
  return fillTemplate(body, displayValues(values));
}

/** The values the form starts with, from the account, the deal and today's date. */
export function prefillValues(input: {
  account: { name: string; city: string | null; sectorLabel: string };
  contact?: { name: string; title: string | null } | null;
  products?: string[];
  annualValue?: number | null;
  /** The term the accepted quote ran for (E15-04); twelve months otherwise. */
  termMonths?: number;
  today: Date;
}): MergeValues {
  const start = input.today;
  const months = input.termMonths ?? 12;
  const end = new Date(
    Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + months, start.getUTCDate()),
  );
  end.setUTCDate(end.getUTCDate() - 1);
  const out: MergeValues = {
    accountName: input.account.name,
    accountCity: input.account.city ?? "",
    sector: input.account.sectorLabel,
    startDate: isoDate(start),
    endDate: isoDate(end),
    termMonths: String(months),
    paymentTerms: "30 days from invoice",
    uptime: "99.9%",
    responseHours: "4",
    customerSignatory: input.contact?.name ?? "",
    customerTitle: input.contact?.title ?? "",
  };
  if (input.products?.length) out.services = input.products.join(", ");
  if (input.annualValue) out.annualValue = String(input.annualValue / 100);
  return out;
}

// ---------- Markdown to PDF blocks (E7-03) ----------

export type DocBlock =
  { kind: "h1" | "h2" | "p"; text: string } | { kind: "li"; text: string } | { kind: "hr" };

/**
 * The small markdown the templates use, as blocks for the PDF: `#` and `##` headings, `-`
 * bullets, `---` rules and paragraphs (consecutive lines join). `**bold**` markers are dropped.
 */
export function markdownBlocks(markdown: string): DocBlock[] {
  const blocks: DocBlock[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) blocks.push({ kind: "p", text: para.join(" ") });
    para = [];
  };
  const clean = (s: string) => s.replace(/\*\*(.+?)\*\*/g, "$1").trim();
  for (const raw of markdown.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) flush();
    else if (/^-{3,}$/.test(line)) {
      flush();
      blocks.push({ kind: "hr" });
    } else if (line.startsWith("## ")) {
      flush();
      blocks.push({ kind: "h2", text: clean(line.slice(3)) });
    } else if (line.startsWith("# ")) {
      flush();
      blocks.push({ kind: "h1", text: clean(line.slice(2)) });
    } else if (/^[-*] /.test(line)) {
      flush();
      blocks.push({ kind: "li", text: clean(line.slice(2)) });
    } else para.push(clean(line));
  }
  flush();
  return blocks;
}

/** Where a contract's files live in the bucket. */
export const storageKeys = {
  pdf: (contractId: string) => `contracts/${contractId}/contract.pdf`,
  signed: (contractId: string) => `contracts/${contractId}/signed.pdf`,
  signature: (contractId: string, signerId: string) =>
    `contracts/${contractId}/signatures/${signerId}.png`,
};

// ---------- Signing (E7-04, E7-05) ----------

/** The progress bar: Draft, Sent, Partially signed, Signed. */
export const CONTRACT_STEPS = ["DRAFT", "SENT", "PARTIALLY_SIGNED", "SIGNED"] as const;

/** Which step is current; ACTIVE (and later) counts as past the last step. */
export function stepIndex(status: ContractStatus): number {
  const i = (CONTRACT_STEPS as readonly string[]).indexOf(status);
  return i === -1 ? CONTRACT_STEPS.length : i;
}

/** The status after a signature: SIGNED once every signer has signed, else PARTIALLY_SIGNED. */
export function statusAfterSigning(signers: readonly { signedAt: Date | null }[]): ContractStatus {
  return signers.every((s) => s.signedAt) ? "SIGNED" : "PARTIALLY_SIGNED";
}

export type TokenState = "ready" | "used" | "closed";

/** Whether a signing link can still be used: once only, and only while the contract is out. */
export function tokenState(signer: { signedAt: Date | null }, status: ContractStatus): TokenState {
  if (signer.signedAt) return "used";
  return status === "SENT" || status === "PARTIALLY_SIGNED" ? "ready" : "closed";
}

/** A data URL from the signature pad -> PNG bytes; null if it is not a PNG of a sane size. */
export function decodeSignaturePng(dataUrl: string): Uint8Array | null {
  const m = /^data:image\/png;base64,([A-Za-z0-9+/]+=*)$/.exec(dataUrl);
  if (!m) return null;
  if (m[1]!.length > 700_000) return null;
  const bytes = Uint8Array.from(atob(m[1]!), (c) => c.charCodeAt(0));
  const PNG = [0x89, 0x50, 0x4e, 0x47];
  if (bytes.length < 60 || bytes.length > 500_000) return null;
  return PNG.every((b, i) => bytes[i] === b) ? bytes : null;
}

// ---------- Renewals (E7-06) ----------

/** Whole days from `now` until `end`, rounding up (ending later today is 1 day, not 0). */
export function daysUntil(end: Date, now: Date): number {
  return Math.ceil((end.getTime() - now.getTime()) / DAY_MS);
}

/** The 90/60/30 mark a contract ending in `days` has reached, or null outside 90 days. */
export function renewalMark(days: number): RenewalMark | null {
  if (days < 0 || days > 90) return null;
  return days <= 30 ? 30 : days <= 60 ? 60 : 90;
}

/** Contracts that renew: signed or live ones, ending within 90 days, soonest first. */
export function renewalsDue<T extends { status: ContractStatus; endDate: Date }>(
  contracts: readonly T[],
  now: Date,
): (T & { days: number; mark: RenewalMark })[] {
  return contracts
    .filter((c) => c.status === "SIGNED" || c.status === "ACTIVE")
    .map((c) => ({ ...c, days: daysUntil(c.endDate, now) }))
    .flatMap((c) => {
      const mark = renewalMark(c.days);
      return mark === null ? [] : [{ ...c, mark }];
    })
    .sort((a, b) => a.endDate.getTime() - b.endDate.getTime());
}
