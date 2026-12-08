// leadgen AI - the rules fallback and the scoring of the labelled sets (E13-06). Pure functions.
//
// When Brutus cannot be used (plan without AI, allowance used up, key unset, error, refused
// reply), `extractStructured` and `classifyText` return null and these rules decide. E13-28,
// E13-29 and E13-32 extend the tables; the labelled sets in ../ai-fixtures/ hold them to a floor.

import type { LeadTriage } from "@prisma/client";

import type { SectorKey } from "../../sectors/types";

import { normaliseText } from "../../../lib/extraction-client";
import type { CompanyProfile, TenderDocument } from "./schemas";

/** A value found by a rule, with the words it came from (the same shape Brutus answers with). */
export type RuleField<V> = { value: V; quote: string };
export type RuleResult<T> = { [K in keyof T]?: RuleField<NonNullable<T[K]>> };

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const wordRe = (word: string) =>
  new RegExp(`(?<![\\p{L}\\p{N}])${escape(word)}(?![\\p{L}\\p{N}])`, "u");

/** The first of `words` in the (normalised) text, as it appears there. */
function firstWord(text: string, words: readonly string[]): string | null {
  let best: { at: number; word: string } | null = null;
  for (const word of words) {
    const m = wordRe(word).exec(text);
    if (m && (!best || m.index < best.at)) best = { at: m.index, word };
  }
  return best?.word ?? null;
}

// ---------------------------------------------------------------------------------------------
// Triage (E13-28): English, Bemba and Nyanja words
// ---------------------------------------------------------------------------------------------

/** Checked in this order on a tie: a message that is spam and a sale is spam. */
const TRIAGE_ORDER: readonly LeadTriage[] = ["SPAM", "JOB_SEEKER", "SUPPLIER", "SUPPORT", "SALES"];

export const TRIAGE_WORDS: Record<LeadTriage, readonly string[]> = {
  SPAM: [
    "you have won",
    "you've won",
    "claim your prize",
    "lottery",
    "jackpot",
    "bitcoin",
    "crypto",
    "forex",
    "double your money",
    "click here",
    "casino",
    "free money",
    "mwapela", // Bemba: "you have won"
    "mwawina", // Bemba/Nyanja: "you have won"
    "mwapambana", // Nyanja: "you have won"
  ],
  JOB_SEEKER: [
    "cv",
    "curriculum vitae",
    "resume",
    "vacancy",
    "vacancies",
    "job opening",
    "looking for a job",
    "looking for employment",
    "employment opportunity",
    "internship",
    "industrial attachment",
    "graduate trainee",
    "incito", // Bemba: work, a job
    "ncito",
    "ndefwaya incito", // Bemba: I want a job
    "ndikufuna ntchito", // Nyanja: I want a job
    "ndifuna ntchito",
    "ntchito iliyonse", // Nyanja: any job
  ],
  SUPPLIER: [
    "we supply",
    "we are suppliers",
    "supplier of",
    "suppliers of",
    "distributor of",
    "we would like to offer",
    "we offer",
    "introduce our company",
    "introduce our services",
    "our catalogue",
    "price list attached",
    "vendor registration",
    "partnership proposal",
    "become your supplier",
  ],
  SUPPORT: [
    "not working",
    "is down",
    "no internet",
    "no connection",
    "outage",
    "fault",
    "complaint",
    "ticket number",
    "reconnect",
    "disconnected",
    "very slow",
    "our link",
    "billing error",
    "wrong invoice",
    "tailebomba", // Bemba: it is not working
    "tayalebomba",
    "ubwafya", // Bemba: a problem
    "ubwafwilisho", // Bemba: help
    "twafweni", // Bemba: help us
    "sikugwira", // Nyanja: not working
    "sizikugwira",
    "yaonongeka", // Nyanja: it is broken
    "vuto", // Nyanja: a problem
    "tithandizeni", // Nyanja: help us
    "sizikugwira ntchito", // Nyanja: they are not working
  ],
  SALES: [
    "quote",
    "quotation",
    "pricing",
    "price",
    "how much",
    "interested in",
    "we need",
    "we would like",
    "looking for",
    "install",
    "installation",
    "connect our",
    "proposal",
    "rfq",
    "subscribe",
    "ndefwaya", // Bemba: I want
    "tulefwaya", // Bemba: we want
    "mutengo", // Bemba: price
    "ni shinga", // Bemba: how much
    "ndikufuna", // Nyanja: I want
    "tikufuna", // Nyanja: we want
    "mtengo", // Nyanja: price
    "ndi zingati", // Nyanja: how much
  ],
};

/**
 * The rules label for an inbound message: the label with the most of its words in the text,
 * ties going to the first in `TRIAGE_ORDER`; a message with none of them is a sales enquiry, so
 * nothing a customer wrote is turned away by a rule. The quote is the first word that decided it.
 */
export function triageByRules(text: string): { label: LeadTriage; quote: string | null } {
  const norm = normaliseText(text);
  let best: { label: LeadTriage; hits: number; quote: string } | null = null;
  for (const label of TRIAGE_ORDER) {
    const words = TRIAGE_WORDS[label];
    const hits = words.filter((w) => wordRe(w).test(norm)).length;
    if (hits > 0 && (!best || hits > best.hits)) {
      best = { label, hits, quote: firstWord(norm, words)! };
    }
  }
  return best ? { label: best.label, quote: best.quote } : { label: "SALES", quote: null };
}

// ---------------------------------------------------------------------------------------------
// Company profile (E13-29)
// ---------------------------------------------------------------------------------------------

export const ZAMBIAN_TOWNS: readonly string[] = [
  "Lusaka",
  "Ndola",
  "Kitwe",
  "Kabwe",
  "Chingola",
  "Mufulira",
  "Luanshya",
  "Livingstone",
  "Kasama",
  "Chipata",
  "Solwezi",
  "Mansa",
  "Choma",
  "Mongu",
  "Kafue",
  "Mazabuka",
  "Chililabombwe",
  "Kalulushi",
  "Kapiri Mposhi",
  "Mpika",
  "Monze",
  "Nakonde",
  "Siavonga",
  "Kalumbila",
  "Petauke",
];

/** Sector words, checked in this order; the first sector with a word in the text wins. */
export const SECTOR_WORDS: readonly [SectorKey, readonly string[]][] = [
  ["BANKING", ["bank", "banking", "microfinance", "lending", "savings and credit", "insurance"]],
  ["MINING", ["mine", "mining", "copper", "cobalt", "smelter", "ore", "quarry"]],
  ["TELECOMS", ["telecoms", "telecommunications", "internet service provider", "isp"]],
  ["ENERGY", ["solar", "energy", "electricity", "power station", "fuel", "petroleum", "hydro"]],
  [
    "EDUCATION_HEALTH",
    ["school", "college", "university", "hospital", "clinic", "health", "pharmacy", "academy"],
  ],
  ["GOVERNMENT", ["ministry", "council", "government", "authority", "agency"]],
  ["NGO", ["ngo", "non-profit", "nonprofit", "charity", "foundation", "humanitarian"]],
  [
    "RETAIL",
    [
      "retail",
      "supermarket",
      "supermarkets",
      "shop",
      "shops",
      "store",
      "stores",
      "wholesale",
      "hardware",
    ],
  ],
];

const PHONE_RE = /(?:\+260|\b0)[\s-]?\(?\d{2,3}\)?[\s-]?\d{3}[\s-]?\d{3,4}\b/;
const EMAIL_RE = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i;

/** The line of the original text that holds a (normalised) phrase, for the quote. */
function lineWith(text: string, phrase: string): string {
  const lines = text.split(/\n+/);
  return lines.find((l) => normaliseText(l).includes(normaliseText(phrase)))?.trim() ?? phrase;
}

/** The rules reading of a company's page: sector, town, phone and email. */
export function companyProfileByRules(text: string): RuleResult<CompanyProfile> {
  const norm = normaliseText(text);
  const out: RuleResult<CompanyProfile> = {};
  for (const [sector, words] of SECTOR_WORDS) {
    const word = firstWord(norm, words);
    if (word) {
      out.sector = { value: sector, quote: lineWith(text, word) };
      break;
    }
  }
  const town = firstWord(
    norm,
    ZAMBIAN_TOWNS.map((t) => t.toLowerCase()),
  );
  if (town) {
    const value = ZAMBIAN_TOWNS.find((t) => t.toLowerCase() === town)!;
    out.town = { value, quote: lineWith(text, town) };
  }
  const phone = PHONE_RE.exec(text)?.[0];
  if (phone) out.phone = { value: phone.trim(), quote: lineWith(text, phone) };
  const email = EMAIL_RE.exec(text)?.[0];
  if (email) out.email = { value: email, quote: lineWith(text, email) };
  return out;
}

// ---------------------------------------------------------------------------------------------
// Tender document (E13-32)
// ---------------------------------------------------------------------------------------------

const MONTHS =
  "january|february|march|april|may|june|july|august|september|october|november|december";
const DATE = `(\\d{1,2}(?:st|nd|rd|th)?\\s+(?:${MONTHS}),?\\s+\\d{4}|\\d{1,2}/\\d{1,2}/\\d{4}|\\d{4}-\\d{2}-\\d{2})`;
const AMOUNT = "((?:k|zmw|usd|us\\$|\\$)\\s?)(\\d+(?:\\.\\d+)?)(?:\\s?(million|m|thousand)\\b)?";

function amountAfter(
  norm: string,
  label: string,
): { value: number; currency: string; quote: string } | null {
  const m = new RegExp(`(?:${label})[^.\\n]{0,40}?${AMOUNT}`, "i").exec(norm);
  if (!m) return null;
  const scale = m[3] === "million" || m[3] === "m" ? 1e6 : m[3] === "thousand" ? 1e3 : 1;
  const prefix = m[1]!.trim();
  return {
    value: Number(m[2]) * scale,
    currency: prefix === "k" || prefix === "zmw" ? "ZMW" : "USD",
    quote: m[0],
  };
}

/** The rules reading of a tender: reference, closing date, value, currency, bid security, email. */
export function tenderByRules(text: string): RuleResult<TenderDocument> {
  const norm = normaliseText(text);
  const out: RuleResult<TenderDocument> = {};
  const ref =
    /\b(?:tender|bid|procurement|reference|ref)\s*(?:no\.?|number|ref\.?)?\s*[:.]?\s*([a-z]{2,}[a-z0-9]*(?:[/-][a-z0-9]+){2,})/i.exec(
      norm,
    );
  if (ref) out.reference = { value: ref[1]!.toUpperCase(), quote: ref[0] };
  const closing = new RegExp(
    `(?:closing date|closes on|deadline|submitted (?:not later than|by|before))[^.\\n]{0,40}?${DATE}`,
    "i",
  ).exec(norm);
  if (closing) out.closingDate = { value: closing[1]!, quote: closing[0] };
  const value = amountAfter(norm, "estimated (?:value|cost|budget)|budget");
  if (value) {
    out.estimatedValue = { value: value.value, quote: value.quote };
    out.currency = { value: value.currency as "ZMW" | "USD", quote: value.quote };
  }
  const security = amountAfter(norm, "bid security|bid bond|tender security");
  if (security) out.bidSecurity = { value: security.value, quote: security.quote };
  const email = EMAIL_RE.exec(norm)?.[0];
  if (email) out.clarificationEmail = { value: email, quote: email };
  return out;
}

// ---------------------------------------------------------------------------------------------
// Scoring the labelled sets (CI against recorded replies, scripts/ai-eval.ts against Brutus)
// ---------------------------------------------------------------------------------------------

export type FieldScore = {
  tp: number;
  fp: number;
  fn: number;
  /** Of the values given, the share that were right (1 when none were given). */
  precision: number;
  /** Of the values expected, the share that were given and right (1 when none were expected). */
  recall: number;
};

/** Equal after `normaliseText` for text; within a millionth for numbers. */
export function sameValue(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Math.abs(a - b) < 1e-6;
  if (a === undefined || a === null || b === undefined || b === null) return false;
  return normaliseText(String(a)) === normaliseText(String(b));
}

function score(tp: number, fp: number, fn: number): FieldScore {
  return {
    tp,
    fp,
    fn,
    precision: tp + fp === 0 ? 1 : tp / (tp + fp),
    recall: tp + fn === 0 ? 1 : tp / (tp + fn),
  };
}

/** Precision and recall per field over examples of expected and actual values. */
export function scoreFields(
  rows: { expected: Record<string, unknown>; actual: Record<string, unknown> }[],
  fields: readonly string[],
): Record<string, FieldScore> {
  const out: Record<string, FieldScore> = {};
  for (const field of fields) {
    let tp = 0;
    let fp = 0;
    let fn = 0;
    for (const { expected, actual } of rows) {
      const want = expected[field];
      const got = actual[field];
      const has = got !== undefined && got !== null;
      if (has && sameValue(want, got)) tp += 1;
      else {
        if (has) fp += 1;
        if (want !== undefined && want !== null) fn += 1;
      }
    }
    out[field] = score(tp, fp, fn);
  }
  return out;
}

/** Precision and recall per label over examples of expected and actual labels (null: none). */
export function scoreLabels<L extends string>(
  rows: { expected: L; actual: L | null }[],
  labels: readonly L[],
): Record<L, FieldScore> {
  const out = {} as Record<L, FieldScore>;
  for (const label of labels) {
    const tp = rows.filter((r) => r.actual === label && r.expected === label).length;
    const fp = rows.filter((r) => r.actual === label && r.expected !== label).length;
    const fn = rows.filter((r) => r.expected === label && r.actual !== label).length;
    out[label] = score(tp, fp, fn);
  }
  return out;
}

/** The values of a reading, without their quotes. */
export function valuesOf(
  result: Readonly<Record<string, { value: unknown } | undefined>>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(result)) {
    if (v) out[k] = v.value;
  }
  return out;
}
