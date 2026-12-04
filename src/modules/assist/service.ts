// assist module - pure rules for smart forms (E5-10 to E5-14). No database, no Brutus.
// The deal and lead forms import the checks, so this file stays free of server-only imports.

import { DEFAULT_CURRENCY, fromMinorUnits } from "@/lib/money";

import {
  DEAL_FIELDS,
  LEAD_FIELDS,
  type AmountRange,
  type AssistForm,
  type DealFields,
  type DealHints,
  type DuplicateHint,
  type FormCheck,
  type LeadFields,
} from "./types";

const DAY_MS = 86_400_000;
export const DEFAULT_CYCLE_DAYS = 90;
const MIN_CYCLE_DAYS = 14;
const MAX_CYCLE_DAYS = 365;
/** Fewer won deals than this and the default cycle is used. */
export const MIN_SAMPLES = 3;
const FAR_CLOSE_MONTHS = 18;
const MAX_FILL_VALUE = 2000;

const MONTHS = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];
const MONTH_RE = `(${MONTHS.join("|")}|${MONTHS.map((m) => m.slice(0, 3)).join("|")})`;

const iso = (d: Date) => d.toISOString().slice(0, 10);
const utcDay = (d: Date) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
const monthIndex = (word: string) => MONTHS.findIndex((m) => m.startsWith(word.slice(0, 3)));
const endOfMonth = (year: number, month: number) => new Date(Date.UTC(year, month + 1, 0));

/** "K250k", "K 1.2M", "ZMW 40 000", "250,000 kwacha" -> kwacha. Null without a currency. */
export function parseKwacha(text: string): number | null {
  const num = String.raw`(\d{1,3}(?:[ ,]\d{3})+|\d+)(?:\.(\d+))?`;
  const unit = String.raw`\s*(k|m|million|thousand)?\b`;
  const before = new RegExp(String.raw`(?:\bk|\bzmw)\s?${num}${unit}`, "i").exec(text);
  const after = before ? null : new RegExp(String.raw`\b${num}${unit}\s*kwacha`, "i").exec(text);
  const m = before ?? after;
  if (!m) return null;
  const whole = Number(m[1]!.replace(/[ ,]/g, ""));
  const value = m[2] ? Number(`${whole}.${m[2]}`) : whole;
  const scale = { k: 1e3, thousand: 1e3, m: 1e6, million: 1e6 }[(m[3] ?? "").toLowerCase()] ?? 1;
  return Math.round(value * scale * 100) / 100;
}

function validDate(year: number, month: number, day: number): Date | null {
  const d = new Date(Date.UTC(year, month, day));
  return d.getUTCMonth() === month && d.getUTCDate() === day ? d : null;
}

/** The next time this day and month come round, today included. */
function nextOccurrence(month: number, day: number, now: Date): Date | null {
  const thisYear = validDate(now.getUTCFullYear(), month, day);
  if (thisYear && thisYear.getTime() >= utcDay(now)) return thisYear;
  return validDate(now.getUTCFullYear() + 1, month, day);
}

/** A close date from notes, as YYYY-MM-DD. A month with no year means the next one. */
export function parseCloseDate(text: string, now: Date): string | null {
  const t = text.toLowerCase();
  const isoMatch = /\b(\d{4})-(\d{2})-(\d{2})\b/.exec(t);
  if (isoMatch) {
    const d = validDate(Number(isoMatch[1]), Number(isoMatch[2]) - 1, Number(isoMatch[3]));
    return d ? iso(d) : null;
  }
  const endOf = new RegExp(String.raw`\bend of ${MONTH_RE}(?:\s+(\d{4}))?`).exec(t);
  if (endOf) {
    const month = monthIndex(endOf[1]!);
    if (endOf[2]) return iso(endOfMonth(Number(endOf[2]), month));
    const thisYear = endOfMonth(now.getUTCFullYear(), month);
    return iso(
      thisYear.getTime() >= utcDay(now) ? thisYear : endOfMonth(now.getUTCFullYear() + 1, month),
    );
  }
  const dayMonth = new RegExp(String.raw`\b(\d{1,2})(?:st|nd|rd|th)? ${MONTH_RE}(?:,?\s+(\d{4}))?`);
  const monthDay = new RegExp(String.raw`\b${MONTH_RE} (\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?`);
  const dm = dayMonth.exec(t);
  const md = dm ? null : monthDay.exec(t);
  if (dm || md) {
    const [day, word, year] = dm ? [dm[1]!, dm[2]!, dm[3]] : [md![2]!, md![1]!, md![3]];
    const month = monthIndex(word);
    const d = year
      ? validDate(Number(year), month, Number(day))
      : nextOccurrence(month, Number(day), now);
    return d ? iso(d) : null;
  }
  const inN = /\bin (\d{1,2}) (week|month)s?\b/.exec(t);
  if (inN) {
    const n = Number(inN[1]);
    if (inN[2] === "week") return iso(new Date(utcDay(now) + n * 7 * DAY_MS));
    const d = new Date(utcDay(now));
    d.setUTCMonth(d.getUTCMonth() + n);
    return iso(d);
  }
  if (/\bnext month\b/.test(t)) {
    return iso(endOfMonth(now.getUTCFullYear(), now.getUTCMonth() + 1));
  }
  return null;
}

function median(sorted: number[]): number {
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function quantile(sorted: number[], q: number): number {
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
}

/** Days from creating a deal to winning it: the median, clamped; null with too few. */
export function typicalCycleDays(won: { createdAt: Date; closedAt: Date }[]): number | null {
  if (won.length < MIN_SAMPLES) return null;
  const days = won
    .map((w) => Math.round((w.closedAt.getTime() - w.createdAt.getTime()) / DAY_MS))
    .sort((a, b) => a - b);
  return Math.min(MAX_CYCLE_DAYS, Math.max(MIN_CYCLE_DAYS, Math.round(median(days))));
}

/** Today plus the cycle (or 90 days), with the line shown under the field. */
export function defaultCloseDate(now: Date, cycleDays: number | null) {
  const days = cycleDays ?? DEFAULT_CYCLE_DAYS;
  return {
    date: iso(new Date(utcDay(now) + days * DAY_MS)),
    reason:
      cycleDays === null
        ? `Today plus ${DEFAULT_CYCLE_DAYS} days. It learns from your won deals.`
        : `Today plus your typical ${cycleDays}-day win.`,
  };
}

/**
 * The middle half and median of deal values (minor units in, the main unit of the
 * organisation's currency out, E12-16); null with too few.
 */
export function amountRange(
  minor: number[],
  currency: string = DEFAULT_CURRENCY,
): AmountRange | null {
  if (minor.length < MIN_SAMPLES) return null;
  const k = minor.map((n) => fromMinorUnits(n, currency)).sort((a, b) => a - b);
  return {
    low: Math.round(quantile(k, 0.25)),
    typical: Math.round(median(k)),
    high: Math.round(quantile(k, 0.75)),
    count: k.length,
  };
}

/** Words that do not tell two companies apart; the lead engine's list (leadgen/service.ts). */
const LEGAL_SUFFIXES = new Set(
  "ltd limited plc inc incorporated llc co company corp corporation pty the and".split(" "),
);

/** "The Kafue-Foods Co. Ltd" -> "kafue foods", as the lead engine matches companies. */
function normaliseCompanyName(name: string): string {
  return name
    .toLowerCase()
    .replace(/&/g, " and ")
    .split(/[^a-z0-9]+/)
    .filter((w) => w && !LEGAL_SUFFIXES.has(w))
    .join(" ");
}

const words = (s: string) =>
  ` ${s
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .join(" ")} `;

/** The option whose name is in the text as whole words; the longest name wins. */
export function matchOption(text: string, options: { id: string; name: string }[]): string | null {
  const hay = words(text);
  let best: { id: string; len: number } | null = null;
  for (const o of options) {
    const name = normaliseCompanyName(o.name);
    if (name && hay.includes(` ${name} `) && (!best || name.length > best.len)) {
      best = { id: o.id, len: name.length };
    }
  }
  return best?.id ?? null;
}

/** Catalogue codes whose code or name is in the text, in catalogue order. */
export function matchProducts(text: string, catalogue: { code: string; name: string }[]): string[] {
  const hay = words(text);
  return catalogue
    .filter((p) => hay.includes(words(p.code)) || hay.includes(words(p.name)))
    .map((p) => p.code);
}

/** An open deal on the account with the same name, ignoring case and punctuation. */
export function dealDuplicate<D extends { id?: string; name: string }>(
  name: string,
  open: D[],
): D | null {
  const key = words(name).trim();
  if (!key) return null;
  return open.find((d) => words(d.name).trim() === key) ?? null;
}

const EMAIL_RE = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i;
const PHONE_RE = /(?:\+260|\b0)[\s-]?\d{2,3}[\s-]?\d{3}[\s-]?\d{3,4}\b/;
const COMPANY_RE =
  /\b(ltd|limited|plc|inc|llc|group|company|co\.|corporation|holdings|enterprises)\b/i;
const NAME_RE = /^[A-Z][a-z'-]+(?: [A-Z][a-z'-]+){1,3}$/;

function labelled(lines: string[], labels: string[]): string | null {
  for (const line of lines) {
    const m = /^([a-z ]+):\s*(.+)$/i.exec(line);
    if (m && labels.includes(m[1]!.trim().toLowerCase())) return m[2]!.trim();
  }
  return null;
}

type FillContext = {
  now: Date;
  accounts: { id: string; name: string }[];
  catalogue: { code: string; name: string }[];
};

/** What the rules can read from pasted text. Only fields they found. */
export function rulesFill(
  form: AssistForm,
  text: string,
  ctx: FillContext,
): Record<string, string> {
  const out: Record<string, string> = {};
  if (form === "deal") {
    const accountId = matchOption(text, ctx.accounts);
    const products = matchProducts(text, ctx.catalogue);
    const amount = parseKwacha(text);
    const closeDate = parseCloseDate(text, ctx.now);
    if (accountId) out.accountId = accountId;
    if (amount !== null) out.amount = String(amount);
    if (closeDate) out.closeDate = closeDate;
    if (products.length) out.productCodes = products.join(", ");
    if (accountId && products.length) {
      const account = ctx.accounts.find((a) => a.id === accountId)!.name;
      const product = ctx.catalogue.find((p) => p.code === products[0])!.name;
      out.name = `${account} - ${product}`.slice(0, 120);
    }
    return out;
  }
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const name =
    labelled(lines, ["name", "contact", "contact name"]) ??
    lines.find((l) => NAME_RE.test(l)) ??
    null;
  const company =
    labelled(lines, ["company", "organisation", "organization"]) ??
    lines.find((l) => COMPANY_RE.test(l) && !EMAIL_RE.test(l)) ??
    null;
  const email = EMAIL_RE.exec(text)?.[0] ?? null;
  const phone = PHONE_RE.exec(text)?.[0] ?? null;
  if (name) out.contactName = name;
  if (company) out.company = company;
  if (email) out.email = email;
  if (phone) out.phone = phone;
  return out;
}

/** Brutus's values over the rules', blanks dropped. */
export function mergeFill(
  rules: Record<string, string>,
  ai: Record<string, string>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries({ ...rules, ...ai })) if (v.trim()) out[k] = v;
  return out;
}

const filled = (v: string | undefined): v is string => !!v && v.trim() !== "";

/** Notes before saving a deal (E5-14). Only for fields filled in; never blocking. */
export function dealChecks(f: DealFields, hints: DealHints | null, now: Date): FormCheck[] {
  const out: FormCheck[] = [];
  if (hints && filled(f.name)) {
    const dup = dealDuplicate(f.name, hints.openDeals);
    if (dup) {
      out.push({
        key: "duplicate",
        text: `This account already has an open deal "${dup.name}" (${dup.stage}).`,
        href: `/pipeline?open=${dup.id}`,
      });
    }
  }
  if (filled(f.closeDate) && /^\d{4}-\d{2}-\d{2}$/.test(f.closeDate)) {
    const close = Date.parse(`${f.closeDate}T00:00:00Z`);
    const far = new Date(utcDay(now));
    far.setUTCMonth(far.getUTCMonth() + FAR_CLOSE_MONTHS);
    if (close < utcDay(now)) {
      out.push({ key: "close-past", text: "The expected close is in the past." });
    } else if (close > far.getTime()) {
      out.push({
        key: "close-far",
        text: `The expected close is over ${FAR_CLOSE_MONTHS} months away; is that right?`,
      });
    }
  }
  const amount = filled(f.amount) ? Number(f.amount.replace(/[ ,]/g, "")) : NaN;
  if (hints?.amount && Number.isFinite(amount) && amount > 0) {
    const t = hints.amount.typical;
    if (amount > t * 3) {
      out.push({
        key: "amount-high",
        text: `That is over three times the typical K${t.toLocaleString("en-US")} for similar deals.`,
      });
    } else if (amount < t / 3) {
      out.push({
        key: "amount-low",
        text: `That is under a third of the typical K${t.toLocaleString("en-US")} for similar deals.`,
      });
    }
  }
  if (filled(f.amount) && f.productCodes !== undefined && !filled(f.productCodes)) {
    out.push({ key: "no-product", text: "Add a product so the deal is scored and forecast." });
  }
  if (filled(f.accountId) && hints?.contactCount === 0) {
    out.push({
      key: "no-contacts",
      text: "This account has no contacts yet; add the decision maker after saving.",
    });
  }
  return out;
}

/** Notes before saving a lead (E5-14). */
export function leadChecks(f: LeadFields, duplicates: DuplicateHint[]): FormCheck[] {
  const out: FormCheck[] = [];
  for (const d of duplicates.slice(0, 1)) {
    out.push({ key: "duplicate", text: `${d.label} is already here (${d.detail}).`, href: d.href });
  }
  if ((filled(f.company) || filled(f.contactName)) && !filled(f.email) && !filled(f.phone)) {
    out.push({ key: "unreachable", text: "Add an email or phone so the lead can be reached." });
  }
  return out;
}

const FIELDS: Record<AssistForm, readonly string[]> = { deal: DEAL_FIELDS, lead: LEAD_FIELDS };

/** Values for "Edit in form" (E5-13), as a URL-safe token. Not signed: it only fills a form. */
export function encodeFill(values: Record<string, string>): string {
  return Buffer.from(JSON.stringify(values)).toString("base64url");
}

/** The form's own text fields from a token; anything else is dropped. Never throws. */
export function decodeFill(form: AssistForm, token: string | undefined): Record<string, string> {
  if (!token) return {};
  let raw: unknown;
  try {
    raw = JSON.parse(Buffer.from(token, "base64url").toString("utf8"));
  } catch {
    return {};
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  for (const key of FIELDS[form]) {
    const v = (raw as Record<string, unknown>)[key];
    if (typeof v === "string" && v.length <= MAX_FILL_VALUE) out[key] = v;
  }
  return out;
}

/** Which form a create tool's proposal can open instead (E5-13), and how its args map. */
const FORM_FOR_TOOL: Record<
  string,
  { form: AssistForm; path: string; rename: Record<string, string> }
> = {
  create_deal: { form: "deal", path: "/pipeline", rename: { products: "productCodes" } },
  create_lead: { form: "lead", path: "/leads", rename: {} },
};

/** "Edit in form" for a proposed new deal or lead: the form opened with its values. */
export function formHrefFor(tool: string, args: Record<string, unknown>): string | null {
  const target = FORM_FOR_TOOL[tool];
  if (!target) return null;
  const values: Record<string, string> = {};
  for (const [key, raw] of Object.entries(args)) {
    const name = target.rename[key] ?? key;
    if (!FIELDS[target.form].includes(name)) continue;
    const value = Array.isArray(raw)
      ? raw.map(String).join(", ")
      : typeof raw === "string" || typeof raw === "number"
        ? String(raw)
        : "";
    if (value.trim()) values[name] = value.slice(0, MAX_FILL_VALUE);
  }
  return `${target.path}?open=new&fill=${encodeFill(values)}`;
}
