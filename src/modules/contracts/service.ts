// contracts module - Templates, PDF, e-sign, renewals.
// Owner: Dev C | Epic: E7 (docs/04-delivery/03-tickets.csv)
//
// Pure business logic - no DB access, no I/O. Unit tests live next to this file
// (`service.test.ts`).

import type { CaseSeverity, ContractStatus } from "@prisma/client";

import { formatDate } from "@/lib/dates";
import { DEFAULT_CURRENCY, formatMoney, fromMinorUnits, parseMoney } from "@/lib/money";
import { HOLDING } from "@/modules/cases/service";
import { SEVERITIES } from "@/modules/cases/types";

import {
  MERGE_FIELD_DEFS,
  RENEWAL_BUCKETS,
  RENEWAL_STAGES,
  type MergeFieldDef,
  type MergeValues,
  type RenewalBucket,
  type RenewalMark,
  type RenewalProgress,
  type RenewalStage,
} from "./types";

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

/**
 * "250,000" or "K 250 000.50" -> 25000000 minor units of the organisation's currency (E12-16);
 * null when it is not a positive amount with at most the currency's decimals.
 */
export function parseAmount(input: string, currency: string = DEFAULT_CURRENCY): number | null {
  const minor = parseMoney(input, currency);
  return minor !== null && minor > 0 ? minor : null;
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
  currency: string = DEFAULT_CURRENCY,
): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const name of fields) {
    const value = values[name]?.trim() ?? "";
    const def = fieldDef(name);
    if (!value) errors[name] = `Enter the ${def.label.toLowerCase()}.`;
    else if (def.kind === "money" && parseAmount(value, currency) === null) {
      errors[name] = "Enter an amount, for example 250,000.";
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

/**
 * What the contract text shows for each value: money in the organisation's currency ("K250,000"),
 * dates as "31 Jan 2027" (a calendar date, the same in every zone).
 */
export function displayValues(
  values: MergeValues,
  currency: string = DEFAULT_CURRENCY,
): MergeValues {
  const out: MergeValues = {};
  for (const [name, raw] of Object.entries(values)) {
    const value = raw.trim();
    const kind = fieldDef(name).kind;
    const minor = kind === "money" ? parseAmount(value, currency) : null;
    const date = kind === "date" ? parseIsoDate(value) : null;
    out[name] =
      minor !== null
        ? formatMoney(minor, currency)
        : date
          ? formatDate(date, { timeZone: "UTC" })
          : value;
  }
  return out;
}

/** The contract text for a template and the form values, formatted for reading. */
export function renderContract(
  body: string,
  values: MergeValues,
  currency: string = DEFAULT_CURRENCY,
) {
  return fillTemplate(body, displayValues(values, currency));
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
  /** The organisation's currency: the annual value is minor units of it. */
  currency?: string;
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
  if (input.annualValue) {
    out.annualValue = String(fromMinorUnits(input.annualValue, input.currency ?? DEFAULT_CURRENCY));
  }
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

// ---------- The contract as a sheet you type on ----------

export type DocSegment = { text: string } | { field: string };

/** A line of template text as plain runs and merge fields, in order, for inline editing. */
export function splitFields(text: string): DocSegment[] {
  const out: DocSegment[] = [];
  let last = 0;
  for (const m of text.matchAll(FIELD)) {
    if (m.index > last) out.push({ text: text.slice(last, m.index) });
    out.push({ field: m[1]! });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}

/** Blocks back to the templates' markdown: `markdownBlocks(blocksToMarkdown(b))` gives `b`. */
export function blocksToMarkdown(blocks: readonly DocBlock[]): string {
  const lines: string[] = [];
  let prev: DocBlock["kind"] | null = null;
  for (const b of blocks) {
    const text = b.kind === "hr" ? "" : b.text.replace(/\s+/g, " ").trim();
    if (b.kind !== "hr" && !text) continue;
    if (prev !== null && !(prev === "li" && b.kind === "li")) lines.push("");
    lines.push(
      b.kind === "hr"
        ? "---"
        : b.kind === "h1"
          ? `# ${text}`
          : b.kind === "h2"
            ? `## ${text}`
            : b.kind === "li"
              ? `- ${text}`
              : text,
    );
    prev = b.kind;
  }
  return lines.join("\n");
}

/** How many times a text uses each merge field. */
export function fieldUseCounts(body: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const m of body.matchAll(FIELD)) out[m[1]!] = (out[m[1]!] ?? 0) + 1;
  return out;
}

/** One line saying what a template is for: its clause headings, or its first paragraph. */
export function templateSummary(body: string, max = 110): string {
  const blocks = markdownBlocks(body);
  // Clause headings tell two templates apart; opening paragraphs usually read the same.
  const clauses = blocks
    .flatMap((b) => (b.kind === "h2" ? [b.text.replace(/^\d+[.)]\s*/, "").trim()] : []))
    .filter((t) => t && !/^signatures?$/i.test(t));
  const first = blocks.find((b) => b.kind === "p");
  if (clauses.length < 2 && (!first || first.kind !== "p")) return "";
  const text =
    clauses.length >= 2
      ? `Covers ${clauses.map((t) => t.toLowerCase()).join(", ")}.`
      : first && first.kind === "p"
        ? first.text.replace(FIELD, (_w, name: string) => fieldDef(name).label.toLowerCase())
        : "";
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

/** Whether a contract's wording is no longer its template's (spacing aside). */
export function wordingDiffers(body: string, templateBody: string): boolean {
  const flat = (s: string) => blocksToMarkdown(markdownBlocks(s));
  return flat(body) !== flat(templateBody);
}

/** How far through its term a contract is today, 0 to 100. */
export function termProgress(c: { startDate: Date; endDate: Date }, now: Date): number {
  const span = c.endDate.getTime() + DAY_MS - c.startDate.getTime();
  if (span <= 0) return 0;
  return Math.min(
    100,
    Math.max(0, Math.round(((now.getTime() - c.startDate.getTime()) / span) * 100)),
  );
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

// ---------- Lifecycle (signed -> active -> expired, terminate, cancel) ----------

/**
 * Where a contract's dates put it today, or null when it stays as it is. A signed contract is
 * live from its start date; a signed or live one has expired once its end date has passed
 * (the end date is the last day covered, so it expires the day after).
 */
export function lifecycleStatus(
  c: { status: ContractStatus; startDate: Date; endDate: Date },
  now: Date,
): ContractStatus | null {
  if (c.status !== "SIGNED" && c.status !== "ACTIVE") return null;
  if (now.getTime() >= c.endDate.getTime() + DAY_MS) return "EXPIRED";
  if (c.status === "SIGNED" && now.getTime() >= c.startDate.getTime()) return "ACTIVE";
  return null;
}

/** What can be done to a contract in each status. One table, not scattered ifs. */
export const CONTRACT_ACTIONS = {
  DRAFT: ["edit", "delete", "duplicate", "generate", "send"],
  SENT: ["void", "resend", "duplicate"],
  PARTIALLY_SIGNED: ["void", "resend", "duplicate"],
  SIGNED: ["terminate", "renew", "duplicate"],
  ACTIVE: ["terminate", "renew", "duplicate"],
  EXPIRED: ["renew", "duplicate"],
  TERMINATED: ["duplicate"],
  VOIDED: ["duplicate"],
} as const satisfies Record<ContractStatus, readonly string[]>;

export type ContractAction = (typeof CONTRACT_ACTIONS)[ContractStatus][number];

export function canDo(status: ContractStatus, action: ContractAction): boolean {
  return (CONTRACT_ACTIONS[status] as readonly string[]).includes(action);
}

// ---------- Signing order, link expiry, reminders ----------

/** A signing link works for this many days after its email; a resend starts it again. */
export const SIGN_LINK_DAYS = 30;
/** Days between reminders to a signer who has not signed, and how many at most. */
export const REMINDER_EVERY_DAYS = 3;
export const MAX_REMINDERS = 3;

export function linkExpiry(sentAt: Date): Date {
  return new Date(sentAt.getTime() + SIGN_LINK_DAYS * DAY_MS);
}

export type SignerTurn = { order: number; signedAt: Date | null };

/** The signer whose turn it is: the first in order who has not signed. Null when all have. */
export function nextSigner<T extends SignerTurn>(signers: readonly T[]): T | null {
  return [...signers].sort((a, b) => a.order - b.order).find((s) => !s.signedAt) ?? null;
}

/**
 * A signing link's state with the order and the expiry: "waiting" while an earlier signer has
 * not signed, "expired" after its date. Plain `tokenState` still decides used and closed.
 */
export function signingState(
  signer: { order: number; signedAt: Date | null; expiresAt: Date | null },
  status: ContractStatus,
  signers: readonly SignerTurn[],
  now: Date,
): TokenState | "waiting" | "expired" {
  const base = tokenState(signer, status);
  if (base !== "ready") return base;
  if (signers.some((s) => s.order < signer.order && !s.signedAt)) return "waiting";
  if (signer.expiresAt && now.getTime() > signer.expiresAt.getTime()) return "expired";
  return "ready";
}

/** Whether a waiting signer is due a reminder: every few days after the email, a few times. */
export function reminderDue(
  s: {
    signedAt: Date | null;
    sentAt: Date | null;
    remindedAt: Date | null;
    reminderCount: number;
    expiresAt: Date | null;
  },
  now: Date,
): boolean {
  if (s.signedAt || !s.sentAt || s.reminderCount >= MAX_REMINDERS) return false;
  if (s.expiresAt && now.getTime() > s.expiresAt.getTime()) return false;
  const last = s.remindedAt ?? s.sentAt;
  return now.getTime() - last.getTime() >= REMINDER_EVERY_DAYS * DAY_MS;
}

// ---------- Renewals ----------

/** A contract's length in whole months, at least one: 1 Jan to 31 Dec is 12. */
export function termMonths(c: { startDate: Date; endDate: Date }): number {
  return Math.max(
    1,
    Math.round((c.endDate.getTime() - c.startDate.getTime() + DAY_MS) / (30.4375 * DAY_MS)),
  );
}

/**
 * The form values for a renewal: the same terms, starting the day after the old contract ends
 * and running for the same length.
 */
export function renewalValues(
  values: MergeValues,
  old: { startDate: Date; endDate: Date },
): MergeValues {
  const start = new Date(old.endDate.getTime() + DAY_MS);
  const term = termMonths(old);
  const end = new Date(
    Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + term, start.getUTCDate()),
  );
  end.setUTCDate(end.getUTCDate() - 1);
  const out: MergeValues = { ...values, startDate: isoDate(start), endDate: isoDate(end) };
  if ("termMonths" in values) out.termMonths = String(term);
  return out;
}

// ---------- List: filters, sorting, totals ----------

export type ContractFilter = "all" | "draft" | "out" | "live" | "renewing" | "closed";

export const CONTRACT_FILTERS: Record<
  ContractFilter,
  { label: string; statuses: ContractStatus[] | null }
> = {
  all: { label: "All", statuses: null },
  draft: { label: "Drafts", statuses: ["DRAFT"] },
  out: { label: "Out for signature", statuses: ["SENT", "PARTIALLY_SIGNED"] },
  live: { label: "Signed and active", statuses: ["SIGNED", "ACTIVE"] },
  renewing: { label: "Ending in 90 days", statuses: ["SIGNED", "ACTIVE"] },
  closed: { label: "Ended", statuses: ["EXPIRED", "TERMINATED", "VOIDED"] },
};

export function parseFilter(v: string): ContractFilter {
  return v in CONTRACT_FILTERS ? (v as ContractFilter) : "all";
}

export type ContractSort = "updated" | "value" | "ends" | "title";
export function parseSort(v: string): { key: ContractSort; dir: "asc" | "desc" } {
  const [key, dir] = v.split(".");
  const k = (["updated", "value", "ends", "title"] as const).find((x) => x === key) ?? "updated";
  return {
    key: k,
    dir:
      dir === "asc"
        ? "asc"
        : dir === "desc"
          ? "desc"
          : k === "ends" || k === "title"
            ? "asc"
            : "desc",
  };
}

/** The money at the top of the list: live annual value, renewing in 90 days, out for signature. */
export function contractTotals(
  rows: readonly { status: ContractStatus; annualValue: number; endDate: Date }[],
  now: Date,
) {
  let live = 0;
  let liveCount = 0;
  let renewing = 0;
  let renewingCount = 0;
  let out = 0;
  let outCount = 0;
  for (const r of rows) {
    if (r.status === "SIGNED" || r.status === "ACTIVE") {
      live += r.annualValue;
      liveCount += 1;
      if (renewalMark(daysUntil(r.endDate, now)) !== null) {
        renewing += r.annualValue;
        renewingCount += 1;
      }
    } else if (r.status === "SENT" || r.status === "PARTIALLY_SIGNED") {
      out += r.annualValue;
      outCount += 1;
    }
  }
  return { live, liveCount, renewing, renewingCount, out, outCount };
}

// ---------- Risk flags (rules, not AI) ----------

export type ContractRisk = { key: string; level: "high" | "medium"; text: string };

const num = (v: string | undefined) => {
  const n = Number(String(v ?? "").replace(/[^\d.]/g, ""));
  return Number.isFinite(n) && String(v ?? "").trim() ? n : null;
};

/**
 * The terms worth a second look before sending, as a table of rules. Each rule reads the form
 * values and says why, using only numbers that are in the contract.
 */
export const RISK_RULES: {
  key: string;
  level: ContractRisk["level"];
  test: (v: MergeValues, c: { startDate: Date; endDate: Date }) => string | null;
}[] = [
  {
    key: "uptime",
    level: "high",
    test: (v) => {
      const n = num(v.uptime);
      return n !== null && n > 99.95
        ? `Uptime of ${v.uptime} is above what the network normally commits (99.9%).`
        : null;
    },
  },
  {
    key: "response",
    level: "medium",
    test: (v) => {
      const n = num(v.responseHours);
      return n !== null && n < 2
        ? `A ${v.responseHours}-hour response time is tighter than the standard 4 hours.`
        : null;
    },
  },
  {
    key: "payment",
    level: "medium",
    test: (v) => {
      const n = num(v.paymentTerms);
      return n !== null && n > 45
        ? `Payment terms of "${v.paymentTerms}" are longer than the standard 30 days.`
        : null;
    },
  },
  {
    key: "term",
    level: "medium",
    test: (_v, c) => {
      const months = Math.round((c.endDate.getTime() - c.startDate.getTime()) / (30.44 * DAY_MS));
      return months > 36
        ? `The term runs past 36 months (to ${isoDate(c.endDate)}), so prices are fixed for a long time.`
        : months < 6
          ? `The term is under 6 months (to ${isoDate(c.endDate)}), so it will need renewing soon.`
          : null;
    },
  },
  {
    key: "signatory",
    level: "high",
    test: (v) =>
      "customerSignatory" in v && !v.customerSignatory?.trim()
        ? "No customer signatory is named."
        : null,
  },
];

export function contractRisks(
  values: MergeValues,
  c: { startDate: Date; endDate: Date },
): ContractRisk[] {
  return RISK_RULES.flatMap((r) => {
    const text = r.test(values, c);
    return text ? [{ key: r.key, level: r.level, text }] : [];
  });
}

// ---------- The renewals page (page review, 16 Dec 2026) ----------

/**
 * The renewal's stage for each status of the renewal contract. A voided renewal never happened,
 * so the contract can be renewed again; one that was ever signed counts as signed.
 */
export const RENEWAL_STAGE_OF: Readonly<Record<ContractStatus, RenewalStage>> = {
  DRAFT: "draft",
  SENT: "out",
  PARTIALLY_SIGNED: "out",
  SIGNED: "signed",
  ACTIVE: "signed",
  EXPIRED: "signed",
  TERMINATED: "signed",
  VOIDED: "none",
};

/** Where a contract's renewal has got; no renewal contract at all is "none". */
export function renewalStage(status: ContractStatus | null | undefined): RenewalStage {
  return status ? RENEWAL_STAGE_OF[status] : "none";
}

/** Lapsed once it has ended, else the 30, 60 or 90 day mark it is under; null beyond 90 days. */
export function renewalBucket(days: number): RenewalBucket | null {
  if (days < 0) return "late";
  const mark = renewalMark(days);
  return mark === null ? null : (String(mark) as RenewalBucket);
}

/** The contracts a renewal can start from: in force, or ended (EXPIRED). */
const RENEWS_FROM = new Set<ContractStatus>(["SIGNED", "ACTIVE", "EXPIRED"]);

/**
 * Whether a contract belongs on the renewals page: signed, active or expired, and either ending
 * within 90 days or ended without a signed renewal (lapsed), which stays until it is renewed. A
 * renewal signed in time keeps it on the page until the old term ends.
 */
export function onRenewalsPage(c: {
  status: ContractStatus;
  days: number;
  stage: RenewalStage;
}): boolean {
  if (!RENEWS_FROM.has(c.status) || c.days > 90) return false;
  return c.days >= 0 || c.stage !== "signed";
}

/** The list's progress filter for a stage: not started, in progress (draft or out) or renewed. */
export function renewalProgress(stage: RenewalStage): RenewalProgress {
  return stage === "none" ? "start" : stage === "signed" ? "done" : "progress";
}

/** The most severe case first, then the oldest. */
export function sortCases<T extends { severity: CaseSeverity; openedAt: string | Date }>(
  cases: readonly T[],
): T[] {
  const at = (d: string | Date) => new Date(d).getTime();
  return [...cases].sort(
    (a, b) =>
      SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity) ||
      at(a.openedAt) - at(b.openedAt),
  );
}

/** Whether an open case should hold the renewal back: high or critical (cases, `HOLDING`). */
export const holdsRenewal = (severity: CaseSeverity) => HOLDING.has(severity);

/** The title without the account's name in front: "Acme - Managed WAN" is "Managed WAN". */
export function shortTitle(title: string, accountName: string): string {
  const prefix = `${accountName} - `;
  return title.startsWith(prefix) && title.length > prefix.length
    ? title.slice(prefix.length)
    : title;
}

/** Ends soonest first, so lapsed ones lead; then by account name. */
export function sortRenewals<T extends { endDate: string | Date; accountName: string }>(
  items: readonly T[],
): T[] {
  const at = (d: string | Date) => new Date(d).getTime();
  return [...items].sort(
    (a, b) => at(a.endDate) - at(b.endDate) || a.accountName.localeCompare(b.accountName),
  );
}

type Filterable = {
  title: string;
  accountName: string;
  days: number;
  bucket: RenewalBucket;
  stage: RenewalStage;
  owner: { id: string };
};

/** The list and board filters; a filter left out (undefined or null) is not applied. */
export type RenewalFilter = {
  /** Every word must appear in the account name or the contract title. */
  q?: string;
  /** The account owner. */
  ownerId?: string | null;
  bucket?: RenewalBucket | null;
  progress?: RenewalProgress | null;
  /** The board's "Ends within": at most this many days left (lapsed ones always pass). */
  within?: number | null;
};

export function filterRenewals<T extends Filterable>(items: readonly T[], f: RenewalFilter): T[] {
  const words = (f.q ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  return items.filter((r) => {
    if (f.ownerId && r.owner.id !== f.ownerId) return false;
    if (f.bucket && r.bucket !== f.bucket) return false;
    if (f.progress && renewalProgress(r.stage) !== f.progress) return false;
    if (f.within != null && r.days > f.within) return false;
    const hay = `${r.accountName} ${r.title}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

export type RenewalSum = { count: number; value: number };
type Summable = { annualValue: number; days: number; bucket: RenewalBucket; stage: RenewalStage };

/** Per time bucket (the tiles and groups): how many, what they are worth, how many not started. */
export function bucketTotals(
  items: readonly Summable[],
): Record<RenewalBucket, RenewalSum & { notStarted: number }> {
  const out = Object.fromEntries(
    RENEWAL_BUCKETS.map((b) => [b, { count: 0, value: 0, notStarted: 0 }]),
  ) as Record<RenewalBucket, RenewalSum & { notStarted: number }>;
  for (const r of items) {
    const t = out[r.bucket];
    t.count += 1;
    t.value += r.annualValue;
    if (r.stage === "none") t.notStarted += 1;
  }
  return out;
}

/** Per board column: how many, what they are worth, how many lapsed and how many due in 30 days. */
export function stageTotals(
  items: readonly Summable[],
): Record<RenewalStage, RenewalSum & { lapsed: number; within30: number }> {
  const out = Object.fromEntries(
    RENEWAL_STAGES.map((s) => [s, { count: 0, value: 0, lapsed: 0, within30: 0 }]),
  ) as Record<RenewalStage, RenewalSum & { lapsed: number; within30: number }>;
  for (const r of items) {
    const t = out[r.stage];
    t.count += 1;
    t.value += r.annualValue;
    if (r.days < 0) t.lapsed += 1;
    else if (r.days <= 30) t.within30 += 1;
  }
  return out;
}

/** The one message the renewal modal leads with, the most pressing first. */
export type RenewalAlertKind = "lapsed" | "case" | "start" | "send" | "reminder";

type Alertable = { days: number; stage: RenewalStage; cases: readonly { severity: CaseSeverity }[] };

/** First match wins: a table, not scattered ifs. */
export const RENEWAL_ALERT_RULES: readonly {
  kind: RenewalAlertKind;
  test: (r: Alertable) => boolean;
}[] = [
  { kind: "lapsed", test: (r) => r.days < 0 },
  {
    kind: "case",
    test: (r) => r.stage !== "signed" && r.cases.some((c) => holdsRenewal(c.severity)),
  },
  { kind: "start", test: (r) => r.stage === "none" && r.days <= 30 },
  { kind: "send", test: (r) => r.stage === "draft" && r.days <= 30 },
  { kind: "reminder", test: (r) => r.stage === "none" },
];

export function renewalAlert(r: Alertable): RenewalAlertKind | null {
  return RENEWAL_ALERT_RULES.find((x) => x.test(r))?.kind ?? null;
}

/**
 * The next 90/60/30 day reminder email to the account owner (`sendRenewalEmails`): the 60 day
 * one while more than 60 days are left, then the 30 day one; none from 30 days on.
 */
export function nextReminder(
  days: number,
  endDate: Date,
): { mark: Exclude<RenewalMark, 90>; on: Date } | null {
  if (days <= 30) return null;
  const mark = days > 60 ? 60 : 30;
  return { mark, on: new Date(endDate.getTime() - mark * DAY_MS) };
}

/** How many of a renewal's signers have signed. */
export function signedCount(signers: readonly { signedAt: string | Date | null }[]): number {
  return signers.filter((s) => s.signedAt).length;
}

/**
 * The signer a reminder goes to: the one whose turn it is, when their link can be sent again
 * (`resendSigningLink` takes "ready" and "expired" only).
 */
export function signerToRemind<T extends { order: number; signedAt: string | Date | null; state: string }>(
  signers: readonly T[],
): T | null {
  const turn = [...signers].sort((a, b) => a.order - b.order).find((s) => !s.signedAt) ?? null;
  return turn && (turn.state === "ready" || turn.state === "expired") ? turn : null;
}

/** "1 year", "2 years", "18 months". */
export function termText(months: number): string {
  if (months % 12 === 0) return months === 12 ? "1 year" : `${months / 12} years`;
  return months === 1 ? "1 month" : `${months} months`;
}
