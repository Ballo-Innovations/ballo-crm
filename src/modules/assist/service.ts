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

/** "about 2.1m", "worth 850k", "2.1 million": the deal's amount when no currency is written. */
export function looseAmount(text: string): number | null {
  const m =
    /\b(?:about|around|roughly|worth|approx(?:imately)?|~)\s*(\d[\d,]*(?:\.\d+)?)\s*(m|million|k|thousand)?\b/i.exec(
      text,
    ) ?? /\b(\d[\d,]*(?:\.\d+)?)\s*(m|million)\b/i.exec(text);
  if (!m) return null;
  const n = Number(m[1]!.replace(/,/g, ""));
  if (!Number.isFinite(n) || n <= 0) return null;
  const scale = { k: 1e3, thousand: 1e3, m: 1e6, million: 1e6 }[(m[2] ?? "").toLowerCase()] ?? 1;
  return Math.round(n * scale * 100) / 100;
}

/** "by June", "in March 2027", "before September": the end of that month, the next one to come. */
export function byMonth(text: string, now: Date): string | null {
  const m = new RegExp(
    String.raw`\b(?:by|in|before|until|closing|close)\s+(?:the end of\s+)?${MONTH_RE}(?:\s+(\d{4}))?`,
  ).exec(text.toLowerCase());
  if (!m) return null;
  const month = monthIndex(m[1]!);
  if (m[2]) return iso(endOfMonth(Number(m[2]), month));
  const thisYear = endOfMonth(now.getUTCFullYear(), month);
  return iso(
    thisYear.getTime() >= utcDay(now) ? thisYear : endOfMonth(now.getUTCFullYear() + 1, month),
  );
}

/**
 * What the deal is for, as its name: the first clause, without the account, an amount or a date.
 * "Kafue Agro: 40 fibre links, about 2.1m, by June" -> "40 fibre links". Not for answers to one
 * question ("Account: ...", "Expected close: ...").
 */
function dealSubject(text: string, ctx: FillContext): string | null {
  if (/^\s*(account|expected close)\s*:/i.test(text)) return null;
  const first = text
    .replace(/^[^:\n]{1,80}:\s*/, "")
    .split(/[,.;\n]| - /)[0]!
    .replace(/\b(they want|wants?|needs?|is buying|buying|for)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (first.length < 3 || first.length > 80 || !/[a-z]{3}/i.test(first)) return null;
  if (looseAmount(first) !== null || parseKwacha(first) !== null || byMonth(first, ctx.now))
    return null;
  if (ctx.accounts.some((a) => a.name.toLowerCase() === first.toLowerCase())) return null;
  return first.charAt(0).toUpperCase() + first.slice(1);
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
  /** E21-02: the values are counts, already whole. */
  counts = false,
): AmountRange | null {
  if (minor.length < MIN_SAMPLES) return null;
  const k = minor.map((n) => (counts ? n : fromMinorUnits(n, currency))).sort((a, b) => a - b);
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
    const amount = parseKwacha(text) ?? looseAmount(text);
    const closeDate = parseCloseDate(text, ctx.now) ?? byMonth(text, ctx.now);
    if (accountId) out.accountId = accountId;
    if (amount !== null) out.amount = String(amount);
    if (closeDate) out.closeDate = closeDate;
    if (products.length) out.productCodes = products.join(", ");
    if (accountId && products.length) {
      const account = ctx.accounts.find((a) => a.id === accountId)!.name;
      const product = ctx.catalogue.find((p) => p.code === products[0])!.name;
      out.name = `${account} - ${product}`.slice(0, 120);
    } else if (accountId || amount !== null || closeDate) {
      // Only alongside something else about a deal: "call them back" names no deal.
      const what = dealSubject(text, ctx);
      if (what) out.name = what;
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

// ---------------------------------------------------------------------------------------------
// AI input views on more forms (design system, "AI input modes on forms"): what the rules read
// when Brutus is off. Each value is a form field as text; only what was found is returned.
// ---------------------------------------------------------------------------------------------

export type FillMoreContext = {
  now: Date;
  accounts: {
    id: string;
    name: string;
    contacts: { id: string; name: string }[];
    opportunities: { id: string; name: string }[];
  }[];
  catalogue: { code: string; name: string }[];
  teams: { id: string; name: string }[];
};

/** Towns a Zambian account is likely to name. Matched as whole words. */
export const TOWNS = [
  "Lusaka",
  "Kitwe",
  "Ndola",
  "Kabwe",
  "Chingola",
  "Mufulira",
  "Livingstone",
  "Luanshya",
  "Kasama",
  "Chipata",
  "Solwezi",
  "Mansa",
  "Mazabuka",
  "Choma",
  "Mongu",
  "Kafue",
  "Kalulushi",
  "Chililabombwe",
  "Kapiri Mposhi",
  "Mpika",
  "Chongwe",
  "Monze",
  "Nakonde",
  "Samfya",
  "Siavonga",
];
const FREE_MAIL = new Set([
  "gmail.com",
  "yahoo.com",
  "outlook.com",
  "hotmail.com",
  "icloud.com",
  "live.com",
  "zamtel.zm",
  "iconnect.zm",
]);
const NUMBER_WORDS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  twelve: 12,
  eighteen: 18,
  twenty: 20,
  thirty: 30,
  sixty: 60,
  ninety: 90,
};
const TITLE_RE =
  /\b(chief [a-z ]*officer|ceo|cfo|cto|coo|cio|head of [a-z ]+|director[a-z ]*|[a-z ]*manager|managing director|owner|founder|engineer|officer|administrator|accountant|procurement[a-z ]*|partner)\b/i;
const URL_RE =
  /\b(?:https?:\/\/)?(?:www\.)?([a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|zm|co\.zm|org|net|io|co|africa)(?:\.zm)?)\b/i;

const num = (w: string): number | null =>
  /^\d+$/.test(w) ? Number(w) : (NUMBER_WORDS[w.toLowerCase()] ?? null);

function personName(text: string): string | null {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.split(/[|,]/)[0]!.trim())
    .filter(Boolean);
  const line = lines.find((l) => NAME_RE.test(l));
  if (line) return line;
  // Two capitalised words, but not a company: not before Ltd, Bank and the like, nor after
  // "from" or "at" ("Mutale here from Kafue Agro Ltd" names no second person).
  const body = text.replace(/^(hi|hello|dear|add|met|call)\b/i, "");
  for (const m of body.matchAll(/\b([A-Z][a-z'-]+ [A-Z][a-z'-]+)\b/g)) {
    const after = body.slice(m.index + m[0].length);
    const before = body.slice(0, m.index);
    if (
      /^\s+(ltd|limited|plc|inc|group|holdings|bank|trust|company|co\b|networks?|mining|agro)/i.test(
        after,
      )
    )
      continue;
    if (/\b(from|at|of|with)\s+$/i.test(before)) continue;
    return m[1]!;
  }
  return null;
}

function influenceOf(title: string): string | null {
  if (/\b(chief|ceo|cfo|cto|coo|cio|managing director|owner|founder)\b/i.test(title)) return "5";
  if (/\b(head|director|partner)\b/i.test(title)) return "4";
  if (/\bmanager\b/i.test(title)) return "3";
  if (/\b(officer|engineer|administrator|accountant)\b/i.test(title)) return "2";
  return null;
}

function relativeDay(text: string, now: Date): string | null {
  const t = text.toLowerCase();
  if (/\byesterday\b/.test(t)) return iso(new Date(utcDay(now) - DAY_MS));
  if (/\btoday\b|\bthis morning\b|\bjust\b/.test(t)) return iso(now);
  const m = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)? ${MONTH_RE}\\b`, "i").exec(t);
  if (m) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), monthIndex(m[2]!), Number(m[1])));
    if (d.getTime() > now.getTime()) d.setUTCFullYear(d.getUTCFullYear() - 1);
    return iso(d);
  }
  return null;
}

/** "K152,000 gross at 8%" -> the discount in main units, whole. Blank when there is no price. */
export function quoteDiscountAmount(
  grossMinor: number,
  pct: number,
  currency: string = DEFAULT_CURRENCY,
): string {
  if (!(grossMinor > 0) || !(pct > 0)) return "";
  return String(Math.round(fromMinorUnits(Math.round((grossMinor * pct) / 100), currency)));
}

function firstSentence(text: string): string {
  return text
    .trim()
    .split(/(?<=[.!?])\s|\n/)[0]!
    .replace(/[.!?]+$/, "")
    .slice(0, 120);
}

/** What the rules can read from text for the account, contact, engagement, quote and invite forms. */
export function rulesFillMore(
  form: "account" | "contact" | "engagement" | "quote" | "invite",
  text: string,
  ctx: FillMoreContext,
): Record<string, string> {
  const out: Record<string, string> = {};
  const email = EMAIL_RE.exec(text)?.[0] ?? null;
  const phone = PHONE_RE.exec(text)?.[0] ?? null;

  if (form === "account") {
    const lines = text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const labelledName = labelled(lines, ["company", "name", "organisation"]);
    const company =
      labelledName ??
      /\b((?:[A-Z][\w&'-]*\s){0,4}(?:Ltd|Limited|PLC|Plc|Inc|Group|Holdings|Trust|Enterprises|Company))\b/.exec(
        text,
      )?.[1];
    if (company) out.name = company.trim();
    const site = URL_RE.exec(text.replace(EMAIL_RE, " "))?.[1];
    const domain = email?.split("@")[1]?.toLowerCase();
    if (site) out.website = site.toLowerCase();
    else if (domain && !FREE_MAIL.has(domain)) out.website = domain;
    const town = TOWNS.find((t) => new RegExp(`\\b${t}\\b`, "i").test(text));
    if (town) out.city = town;
    const staff = /(\d[\d,]*)\s*(?:staff|employees|people|workers)\b/i.exec(text);
    if (staff) out.employees = staff[1]!.replace(/,/g, "");
    const sites =
      /\b(\d+|[a-z]+)\s+(?:sites|depots|branches|clinics|outlets|offices|schools|locations|stores|mines)\b/i.exec(
        text,
      );
    const n = sites ? num(sites[1]!) : null;
    if (n) out.sites = String(n);
    return out;
  }

  if (form === "contact") {
    const name = personName(text);
    if (name) {
      const [first, ...rest] = name.split(" ");
      out.firstName = first!;
      if (rest.length) out.lastName = rest.join(" ");
    }
    const title = TITLE_RE.exec(text)?.[1]?.trim();
    if (title) {
      out.title = title
        .replace(/\b\w/g, (c) => c.toUpperCase())
        .replace(/\b(Of|And)\b/g, (w) => w.toLowerCase())
        .replace(/\b(Ceo|Cfo|Cto|Coo|Cio)\b/g, (w) => w.toUpperCase());
      const inf = influenceOf(title);
      if (inf) out.influence = inf;
    }
    if (email) out.email = email;
    if (phone) out.phone = phone;
    if (/\b(champion|supporter|supportive|on our side|keen|positive)\b/i.test(text))
      out.stance = "SUPPORTER";
    else if (/\b(sceptic|skeptic|against|blocker|negative|unhappy|doubtful)\b/i.test(text))
      out.stance = "SKEPTIC";
    return out;
  }

  if (form === "engagement") {
    const t = text.toLowerCase();
    if (/\b(data[- ]?cent(re|er) tour|dc tour|site tour)\b/.test(t)) out.type = "DC_TOUR";
    else if (/\bdemo(ed|nstration)?\b/.test(t)) out.type = "DEMO";
    else if (/\b(expo|event|conference|summit|workshop|breakfast)\b/.test(t)) out.type = "EVENT";
    else if (/\b(met|meeting|meet|visited|visit|sat down)\b/.test(t)) out.type = "MEETING";
    const accountId = matchOption(text, ctx.accounts);
    const account = ctx.accounts.find((a) => a.id === accountId);
    if (account) {
      out.accountId = account.id;
      const contact = account.contacts.find(
        (c) =>
          matchOption(text, [c]) || matchOption(text, [{ id: c.id, name: c.name.split(" ")[0]! }]),
      );
      if (contact) out.contactId = contact.id;
      const deal = matchOption(text, account.opportunities);
      if (deal) out.opportunityId = deal;
    }
    const date = relativeDay(text, ctx.now);
    if (date) out.date = date;
    const title = firstSentence(text);
    if (title) out.title = title;
    out.body = text.trim().slice(0, 2000);
    const products = matchProducts(text, ctx.catalogue);
    if (out.type === "DEMO" && products.length) out.productCode = products[0]!;
    return out;
  }

  if (form === "quote") {
    const term = /\b(\d+|[a-z]+)[\s-]+(years?|months?)\b/i.exec(text);
    const termN = term ? num(term[1]!) : null;
    const months = termN ? String(/year/i.test(term![2]!) ? termN * 12 : termN) : null;
    const pct = /(\d+(?:\.\d+)?)\s*%/.exec(text)?.[1];
    const hay = words(text);
    const lines = ctx.catalogue
      .filter(
        (p) =>
          hay.includes(words(p.code)) ||
          hay.includes(words(p.name)) ||
          hay.includes(words(p.name.split(" ").slice(0, 2).join(" "))),
      )
      .map((p) => {
        const nameRe = new RegExp(
          `(\\d+)\\s*(?:x\\s*)?(?:${p.code}|${p.name.split(" ").slice(0, 2).join(" ")})`,
          "i",
        );
        const q = nameRe.exec(text)?.[1] ?? /\b(\d+)\s*(?:x\b|sites|links|units)/i.exec(text)?.[1];
        return {
          productCode: p.code,
          quantity: q ?? "1",
          termMonths: months ?? "12",
          ...(pct ? { discountPct: pct } : {}),
        };
      });
    if (lines.length) out.lines = JSON.stringify(lines);
    const valid = /valid (?:to|until|till|through)\s+(.{3,30})/i.exec(text);
    const until = valid ? parseCloseDate(valid[1]!, ctx.now) : null;
    if (until) out.validUntil = until;
    return out;
  }

  // invite
  const name = personName(text.replace(EMAIL_RE, " "));
  if (name) out.name = name;
  if (email) out.email = email;
  const t = text.toLowerCase();
  if (/\b(read[- ]?only|viewer|view only|finance)\b/.test(t)) out.role = "READONLY";
  else if (/\badmin(istrator)?\b/.test(t)) out.role = "ADMIN";
  else if (/\bmanager|head of sales|team lead\b/.test(t)) out.role = "MANAGER";
  else if (/\bmarketing\b/.test(t)) out.role = "MARKETING";
  else if (/\blegal|lawyer\b/.test(t)) out.role = "LEGAL";
  else if (/\b(rep|sales|account manager|seller)\b/.test(t)) out.role = "REP";
  const team = matchOption(text, ctx.teams);
  if (team) out.teamId = team;
  return out;
}

/** What "Start from the goal" on New message sets up before the message is drafted. */
export type GoalPlan = {
  playKey: string | null;
  audience: "contacts" | "leads";
  channel: "sms" | "email" | "whatsapp" | null;
  tier: "TIER1" | "TIER2" | "TIER3" | null;
  leadStatus: "NEW" | "CONTACTED" | "QUALIFIED" | null;
};

/** Words that point at each suggested campaign, most specific first. */
const GOAL_PLAYS: [RegExp, string][] = [
  [/\brenew(al|als|ing)?\b|contract(s)? (ending|expir)/i, "renewals"],
  [/\b(at[- ]risk|churn|unhappy|complain)/i, "at_risk"],
  [/\b(upsell|cross[- ]sell|next (best )?product|add[- ]on|upgrade)/i, "upsell"],
  [/\b(stalled|stuck|quiet deals?|gone quiet|no activity|restart)/i, "stalled_deals"],
  [/\b(closing|close this month|push deals|end of (the )?month)/i, "closing_deals"],
  [/\b(silent|last check|close[- ]out|no reply|not replied)/i, "lead_close_out"],
  [/\b(follow[- ]?up|chase) (contacted )?leads?/i, "lead_follow_up"],
  [/\b(new leads?|introduce|first touch|welcome)/i, "new_leads"],
  [/\b(key accounts?|tier ?1|strategic|stay close|relationship)/i, "quiet_key_accounts"],
];

/** The rules' plan for a goal. A play when the words point at one; otherwise filters. */
export function planFromGoal(goal: string): GoalPlan {
  const t = goal.toLowerCase();
  const play = GOAL_PLAYS.find(([re]) => re.test(goal))?.[1] ?? null;
  const channel = /\bwhats ?app\b/.test(t)
    ? "whatsapp"
    : /\b(e-?mail|newsletter)\b/.test(t)
      ? "email"
      : /\b(sms|text)\b/.test(t)
        ? "sms"
        : null;
  const leads = /\bleads?\b|prospects?\b/.test(t) && !/\bcustomers?|accounts?|clients?\b/.test(t);
  const tier = /\btier ?1\b|strategic|key accounts?/.test(t)
    ? "TIER1"
    : /\btier ?2\b/.test(t)
      ? "TIER2"
      : /\btier ?3\b/.test(t)
        ? "TIER3"
        : null;
  const leadStatus = !leads
    ? null
    : /\bqualified\b/.test(t)
      ? "QUALIFIED"
      : /\bcontacted\b/.test(t)
        ? "CONTACTED"
        : /\bnew\b/.test(t)
          ? "NEW"
          : null;
  return { playKey: play, audience: leads ? "leads" : "contacts", channel, tier, leadStatus };
}
