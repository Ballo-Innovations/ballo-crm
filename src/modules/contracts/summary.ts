// contracts module - the plain-language summary of a contract (Brutus), with the rule-based
// risk flags as its facts. Pure: the prompt, the template fallback and the reply check. The
// reply goes through the same `checkFacts` as every narrative, so a number or product that is
// not in the contract cannot reach the screen (test strategy, "AI features").

import { formatDate } from "@/lib/dates";
import { DEFAULT_CURRENCY, formatMoney, fromMinorUnits } from "@/lib/money";
import type { DraftTask } from "@/lib/narrative-client";
import { checkFacts, type Accepted } from "@/modules/intelligence/narrative/service";

import type { ContractRisk } from "./service";
import { fieldDef } from "./service";
import type { MergeValues } from "./types";

export type ContractSummaryFacts = {
  title: string;
  accountName: string;
  templateName: string;
  /** Minor units of `currency`. */
  annualValue: number;
  /** The organisation's currency (E12-16); kwacha when left out. */
  currency?: string;
  startDate: Date;
  endDate: Date;
  values: MergeValues;
  risks: readonly ContractRisk[];
};

export const SUMMARY_LIMITS = { maxChars: 420, maxSentences: 4 } as const;

const SKIP = new Set(["accountName", "annualValue", "startDate", "endDate"]);
const currencyOf = (f: ContractSummaryFacts) => f.currency ?? DEFAULT_CURRENCY;
/** Contract dates are calendar dates stored as UTC midnight: the same day in every zone. */
const day = (d: Date) => formatDate(d, { timeZone: "UTC" });

/** The contract as "Label: value" lines: only what is in the contract and the rules. */
export function summaryFactLines(f: ContractSummaryFacts): string[] {
  return [
    `Contract: ${f.title}`,
    `Customer: ${f.accountName}`,
    `Type: ${f.templateName}`,
    `Annual value: ${formatMoney(f.annualValue, currencyOf(f))}`,
    `Runs from ${day(f.startDate)} to ${day(f.endDate)}`,
    ...Object.entries(f.values)
      .filter(([k, v]) => !SKIP.has(k) && v.trim())
      .map(([k, v]) => `${fieldDef(k).label}: ${v}`),
    ...f.risks.map((r) => `Check: ${r.text}`),
  ];
}

export function buildSummaryPrompt(f: ContractSummaryFacts): string {
  return [
    "Summarise a customer contract for a colleague at a connectivity and data-centre provider in Zambia. Describe the contract; do not sell or suggest other products.",
    "In two or three plain sentences (under 400 characters), say what this contract commits both sides to, then name the one term most worth checking before it is sent. Write nothing else: no greeting, no list, no quotation marks.",
    "Use only the facts below. Do not add any number, date, price or product that is not listed.",
    "",
    ...summaryFactLines(f),
  ].join("\n");
}

/**
 * Our own prompt through Brutus's general task: the crm-narrative kinds are written for sales
 * recommendations and turned a contract summary into a pitch. `acceptSummary` is the check.
 */
export function summaryTask(f: ContractSummaryFacts): DraftTask {
  return { kind: "draft", instructions: buildSummaryPrompt(f) };
}

/** The template when Brutus can't be used: the same facts in fixed words. */
export function summaryFallback(f: ContractSummaryFacts): string {
  const base = `${f.templateName} with ${f.accountName} worth ${formatMoney(f.annualValue, currencyOf(f))} a year, from ${day(f.startDate)} to ${day(f.endDate)}.`;
  const first = f.risks[0];
  return first
    ? `${base} Check before sending: ${first.text}`
    : `${base} No terms stand out from the standard.`;
}

export function acceptSummary(reply: string, f: ContractSummaryFacts): Accepted {
  return checkFacts(reply, {
    texts: summaryFactLines(f),
    numbers: [fromMinorUnits(f.annualValue, currencyOf(f))],
    currency: currencyOf(f),
    ownProducts: [],
    catalogue: [],
    limits: SUMMARY_LIMITS,
  });
}
