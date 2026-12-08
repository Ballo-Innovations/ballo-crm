// intelligence module, narrative - the words around a recommendation (E5-02).
// docs/05-qa/01-test-strategy.md, "AI features": the prompt is built from the rule engine's
// facts only, and every reply is checked before it is shown or cached, so a number or product
// the rules never produced cannot reach the screen.
//
// Pure business logic - no DB access, no I/O. Unit tests: `narrative.test.ts`.

import { currencySymbol, DEFAULT_CURRENCY, formatMoney, fromMinorUnits } from "@/lib/money";
import type { NarrativeTask } from "@/lib/narrative-client";

import { recommendationTemplate } from "../recommender/service";

/** What the model is told, and what its reply is checked against. Nothing else about the account. */
export type RecommendationFacts = {
  accountName: string;
  productCode: string;
  productName: string;
  /** 0.05 to 0.95. */
  probability: number;
  /** Annual value in minor units of `currency`. */
  estimatedValue: number;
  /** The organisation's currency (E12-16); kwacha when left out. */
  currency?: string;
  reasons: readonly string[];
  /** The product catalogue, used only to spot a reply that names a product not in the facts. */
  catalogue: readonly { code: string; name: string }[];
};

export type Accepted = { ok: true; text: string } | { ok: false; reason: RejectReason };
export type RejectReason =
  | "empty"
  | "too long"
  | "too many sentences"
  | "unfinished"
  | "number not in the facts"
  | "product not in the facts"
  | "pronoun not inferred";

/** A narrative is one or two sentences; three is the most the checker lets through. */
export const NARRATIVE_LIMITS = { maxChars: 300, maxSentences: 3 } as const;

const percent = (p: number) => Math.round(p * 100);
const currencyOf = (f: { currency?: string }) => f.currency ?? DEFAULT_CURRENCY;

/** The rule output as "Label: value" lines, shared by the prompt and the Brutus task. */
function recommendationFactLines(f: RecommendationFacts): string[] {
  return [
    `Account: ${f.accountName}`,
    `Recommended product: ${f.productName}`,
    `Adoption probability: ${percent(f.probability)}%`,
    `Estimated annual value: ${formatMoney(f.estimatedValue, currencyOf(f))}`,
  ];
}

/**
 * The prompt for one recommendation: only the rule engine's output (account name, product,
 * probability, estimated value, reasons), and an instruction to write one or two sentences.
 * The same facts always give the same text, because the cache key is a hash of it.
 */
export function buildRecommendationPrompt(f: RecommendationFacts): string {
  return [
    "You are helping a B2B sales rep at a data-centre and connectivity provider in Zambia.",
    "Write one or two plain sentences, under 300 characters in all, telling the rep why to offer the product below to this account. Write nothing else: no greeting, no list, no quotation marks.",
    "Use only the facts below. Do not add any number, price, percentage or product that is not listed.",
    "",
    ...recommendationFactLines(f),
    "Reasons:",
    ...f.reasons.map((r) => `- ${r}`),
  ].join("\n");
}

/** The spec's template: "Recommend {product} ({p}%): {reasons joined}." */
export function recommendationFallback(f: RecommendationFacts): string {
  return recommendationTemplate(f);
}

/** Currency signs and the common ISO codes a reply might use. */
const CURRENCY_MARK =
  /[$€£¥₹₦₵]|\b(?:USD|EUR|GBP|ZAR|KES|UGX|TZS|NGN|GHS|BWP|MWK|ZMW|JPY|CNY|INR|AUD|CAD|CHF)\b/g;

const NUMBER = /(\d[\d,]*(?:\.\d+)?)\s?([kKmM])?(?![A-Za-z0-9])/g;
const MULTIPLIER: Record<string, number> = { k: 1_000, m: 1_000_000 };

/** Every number in a text, with "200k" read as 200,000 and "1.2m" as 1,200,000. */
function numbersIn(text: string): number[] {
  return [...text.matchAll(NUMBER)].map(
    (m) => Number(m[1]!.replace(/,/g, "")) * (m[2] ? MULTIPLIER[m[2].toLowerCase()]! : 1),
  );
}

/** How a product can be named: its code and each part of its name ("Managed Security", "SOC"). */
function productTerms(p: { code: string; name: string }): string[] {
  const parts = p.name
    .replace(/\(.*?\)/g, "")
    .split("/")
    .map((s) => s.trim());
  return [p.code, p.name, ...parts].map((s) => s.toLowerCase()).filter((s) => s.length >= 3);
}

const mentions = (text: string, term: string) =>
  new RegExp(`(^|[^a-z0-9])${term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z0-9]|$)`).test(text);

/** Trim, join lines, drop wrapping quotes and long dashes. */
function tidy(reply: string): string {
  return reply
    .replace(/\s*[–—]\s*/g, ", ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^["'“‘]+|["'”’]+$/g, "")
    .trim();
}

export type CheckFacts = {
  /** Every string the model was given; numbers and product names in them are allowed. */
  texts: readonly string[];
  /** Numbers that are facts but are not spelled out in `texts` the way a reply would say them. */
  numbers: readonly number[];
  /** The organisation's currency (E12-16): its code may be named; any other currency may not. */
  currency?: string;
  /** Products the text is about; these may be named freely. */
  ownProducts: readonly string[];
  catalogue: readonly { code: string; name: string }[];
  limits: { maxChars: number; maxSentences: number };
};

/** The checks shared by every kind of narrative, and by the agent's replies (ADR-006). */
export function checkFacts(reply: string, f: CheckFacts): Accepted {
  const text = tidy(reply ?? "");
  if (!text) return { ok: false, reason: "empty" };
  if (text.length > f.limits.maxChars) return { ok: false, reason: "too long" };
  const sentences = text.match(/[.!?]+(?=\s|$)/g)?.length ?? 0;
  if (sentences > f.limits.maxSentences) return { ok: false, reason: "too many sentences" };
  // A reply cut off mid-sentence reads as broken on the card (seen in real output, E5-07).
  if (!/[.!?]$/.test(text)) return { ok: false, reason: "unfinished" };

  const factsText = f.texts.join(" \n ");
  const allowed = new Set([...f.numbers, ...numbersIn(factsText)]);
  // A currency sign or code is allowed only when the facts use it, or it is the organisation's
  // own currency, by code or sign (E12-16): "$" for a dollar organisation, never for a kwacha one.
  const own = f.currency ?? DEFAULT_CURRENCY;
  const ownMarks = new Set([own, currencySymbol(own)]);
  const foreign = [...text.matchAll(CURRENCY_MARK)].some(
    ([mark]) => !ownMarks.has(mark) && !factsText.includes(mark),
  );
  if (foreign || numbersIn(text).some((n) => !allowed.has(n))) {
    return { ok: false, reason: "number not in the facts" };
  }

  const lower = text.toLowerCase();
  const known = factsText.toLowerCase();
  const stray = f.catalogue
    .filter((p) => !f.ownProducts.includes(p.code))
    .some((p) => productTerms(p).some((term) => mentions(lower, term) && !mentions(known, term)));
  if (stray) return { ok: false, reason: "product not in the facts" };

  return { ok: true, text };
}

/**
 * Checks a model reply against the facts. Rejects one that is empty, longer than 300 characters
 * or three sentences, cut off before its full stop, contains a number (percentage, amount or count) that is not in the facts,
 * or names a catalogue product the facts do not mention. Returns the tidied text when it passes.
 */
export function acceptNarrative(reply: string, f: RecommendationFacts): Accepted {
  return checkFacts(reply, {
    texts: [f.accountName, f.productName, f.productCode, ...f.reasons],
    numbers: [percent(f.probability), fromMinorUnits(f.estimatedValue, currencyOf(f))],
    currency: currencyOf(f),
    ownProducts: [f.productCode],
    catalogue: f.catalogue,
    limits: NARRATIVE_LIMITS,
  });
}

// ---------- Focus List one-liners (E5-04) ----------

/** What the model is told about one Focus List row, and what its reply is checked against. */
export type FocusFacts = {
  dealName: string;
  accountName: string;
  stage: string;
  grade: string;
  score: number;
  /** Weighted value in minor units of `currency`. */
  weightedValue: number;
  /** The organisation's currency (E12-16); kwacha when left out. */
  currency?: string;
  /** "Closes in 12 days", "Quiet 18 days", or null when nothing is urgent. */
  urgency: string | null;
  /** The first next best action, or null. */
  nextStep: string | null;
  productCodes: readonly string[];
  catalogue: readonly { code: string; name: string }[];
};

/** A one-liner is one sentence; two short ones are let through. */
export const ONELINER_LIMITS = { maxChars: 200, maxSentences: 2 } as const;

/** The prompt for one Focus List row: only what the row already shows. */
export function buildFocusPrompt(f: FocusFacts): string {
  return [
    "You are helping a B2B sales rep at a data-centre and connectivity provider in Zambia decide what to work on today.",
    "Write one short plain sentence, under 160 characters, saying why this deal deserves attention today and what to do next. Write nothing else: no greeting, no list, no quotation marks.",
    "Use only the facts below. Do not add any number, price, percentage, date or product that is not listed.",
    "",
    ...focusFactLines(f),
  ].join("\n");
}

/** What a Focus List row shows as "Label: value" lines, shared by the prompt and the Brutus task. */
function focusFactLines(f: FocusFacts): string[] {
  return [
    `Deal: ${f.dealName}`,
    `Account: ${f.accountName}`,
    `Stage: ${f.stage}`,
    `Grade: ${f.grade} (score ${f.score})`,
    `Weighted value: ${formatMoney(f.weightedValue, currencyOf(f), { compact: true })}`,
    `Urgency: ${f.urgency ?? "none"}`,
    `Next step: ${f.nextStep ?? "none"}`,
  ];
}

// ---------- The Brutus crm-narrative task (E5-07) ----------

/** The task's own limits (Brutus repo, crm-narrative-schema.ts); a payload past them is a 400. */
const TASK_LIMITS = { facts: 24, factChars: 300, avoidTerms: 80, termChars: 80 } as const;

const clipFacts = (lines: string[]) =>
  lines.slice(0, TASK_LIMITS.facts).map((line) => line.slice(0, TASK_LIMITS.factChars));

/** How every catalogue product outside `own` can be named: the names the text must not use. */
function termsToAvoid(
  catalogue: readonly { code: string; name: string }[],
  own: readonly string[],
): string[] {
  const terms = catalogue
    .filter((p) => !own.includes(p.code))
    .flatMap(productTerms)
    .filter((term) => term.length <= TASK_LIMITS.termChars);
  return [...new Set(terms)].slice(0, TASK_LIMITS.avoidTerms);
}

/** What Brutus is sent for one recommendation: the facts of `buildRecommendationPrompt`, as data. */
export function recommendationTask(f: RecommendationFacts): NarrativeTask {
  return {
    kind: "recommendation",
    facts: clipFacts([...recommendationFactLines(f), ...f.reasons.map((r) => `Reason: ${r}`)]),
    numbers: [percent(f.probability), fromMinorUnits(f.estimatedValue, currencyOf(f))],
    avoidTerms: termsToAvoid(f.catalogue, [f.productCode]),
  };
}

/** What Brutus is sent for one Focus List row: the facts of `buildFocusPrompt`, as data. */
export function focusTask(f: FocusFacts): NarrativeTask {
  return {
    kind: "focus",
    facts: clipFacts(focusFactLines(f)),
    numbers: [f.score, fromMinorUnits(f.weightedValue, currencyOf(f))],
    avoidTerms: termsToAvoid(f.catalogue, f.productCodes),
  };
}

/** `acceptNarrative` for a Focus List one-liner: the same checks, with a shorter limit. */
export function acceptOneLiner(reply: string, f: FocusFacts): Accepted {
  return checkFacts(reply, {
    texts: [
      f.dealName,
      f.accountName,
      f.stage,
      f.grade,
      f.urgency ?? "",
      f.nextStep ?? "",
      formatMoney(f.weightedValue, currencyOf(f), { compact: true }),
      ...f.productCodes,
    ],
    numbers: [f.score, fromMinorUnits(f.weightedValue, currencyOf(f))],
    currency: currencyOf(f),
    ownProducts: f.productCodes,
    catalogue: f.catalogue,
    limits: ONELINER_LIMITS,
  });
}
