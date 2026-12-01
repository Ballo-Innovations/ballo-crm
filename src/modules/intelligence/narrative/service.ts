// intelligence module, narrative - the words around a recommendation (E5-02).
// docs/05-qa/01-test-strategy.md, "AI features": the prompt is built from the rule engine's
// facts only, and every reply is checked before it is shown or cached, so a number or product
// the rules never produced cannot reach the screen.
//
// Pure business logic - no DB access, no I/O. Unit tests: `narrative.test.ts`.

import { formatZMW } from "@/lib/money";

import { recommendationTemplate } from "../recommender/service";

/** What the model is told, and what its reply is checked against. Nothing else about the account. */
export type RecommendationFacts = {
  accountName: string;
  productCode: string;
  productName: string;
  /** 0.05 to 0.95. */
  probability: number;
  /** Annual value in ngwee. */
  estimatedValue: number;
  reasons: readonly string[];
  /** The product catalogue, used only to spot a reply that names a product not in the facts. */
  catalogue: readonly { code: string; name: string }[];
};

export type Accepted = { ok: true; text: string } | { ok: false; reason: RejectReason };
export type RejectReason =
  | "empty"
  | "too long"
  | "too many sentences"
  | "number not in the facts"
  | "product not in the facts";

/** A narrative is one or two sentences; three is the most the checker lets through. */
export const NARRATIVE_LIMITS = { maxChars: 300, maxSentences: 3 } as const;

const percent = (p: number) => Math.round(p * 100);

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
    `Account: ${f.accountName}`,
    `Recommended product: ${f.productName}`,
    `Adoption probability: ${percent(f.probability)}%`,
    `Estimated annual value: ${formatZMW(f.estimatedValue)}`,
    "Reasons:",
    ...f.reasons.map((r) => `- ${r}`),
  ].join("\n");
}

/** The spec's template: "Recommend {product} ({p}%): {reasons joined}." */
export function recommendationFallback(f: RecommendationFacts): string {
  return recommendationTemplate(f);
}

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

/**
 * Checks a model reply against the facts. Rejects one that is empty, longer than 300 characters
 * or three sentences, contains a number (percentage, amount or count) that is not in the facts,
 * or names a catalogue product the facts do not mention. Returns the tidied text when it passes.
 */
export function acceptNarrative(reply: string, f: RecommendationFacts): Accepted {
  const text = tidy(reply ?? "");
  if (!text) return { ok: false, reason: "empty" };
  if (text.length > NARRATIVE_LIMITS.maxChars) return { ok: false, reason: "too long" };
  const sentences = text.match(/[.!?]+(?=\s|$)/g)?.length ?? 0;
  if (sentences > NARRATIVE_LIMITS.maxSentences) return { ok: false, reason: "too many sentences" };

  const factsText = [f.accountName, f.productName, f.productCode, ...f.reasons].join(" \n ");
  const allowed = new Set([
    percent(f.probability),
    f.estimatedValue / 100,
    ...numbersIn(factsText),
  ]);
  if (/[$€£]|\bUSD\b/.test(text) || numbersIn(text).some((n) => !allowed.has(n))) {
    return { ok: false, reason: "number not in the facts" };
  }

  const lower = text.toLowerCase();
  const known = factsText.toLowerCase();
  const stray = f.catalogue
    .filter((p) => p.code !== f.productCode)
    .some((p) => productTerms(p).some((term) => mentions(lower, term) && !mentions(known, term)));
  if (stray) return { ok: false, reason: "product not in the facts" };

  return { ok: true, text };
}
