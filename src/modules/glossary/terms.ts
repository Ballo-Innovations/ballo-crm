// Plain-language definitions of the sales terms the app uses, in one place: the Term tooltip,
// page copy and Brutus all read from here so the wording is the same everywhere.

import { B2B_NOUNS } from "@/modules/industry/packs";
import type { NounKey, Vocabulary } from "@/modules/industry/types";

export const GLOSSARY = {
  arr: {
    term: "ARR",
    name: "Annual recurring revenue",
    definition: "What an account pays us per year on its active contracts.",
  },
  keyAccounts: {
    term: "Key accounts",
    name: "Key accounts (ABM)",
    definition:
      "The accounts we target on purpose, one by one, ranked by tier. Also called account-based marketing (ABM).",
  },
  tier: {
    term: "Tier",
    name: "Account tier",
    definition:
      "How important an account is to us: Tier 1 gets the most attention, Tier 3 the least.",
  },
  engagement: {
    term: "Engagement",
    name: "Engagement score",
    definition:
      "0 to 100: how active the account has been with us lately (meetings, calls, emails, replies). Higher is warmer.",
  },
  openPipeline: {
    term: "Open pipeline",
    name: "Open pipeline",
    definition: "The total value of this account's deals that are not won or lost yet.",
  },
  weighted: {
    term: "Weighted",
    name: "Weighted value",
    definition: "A deal's value times its chance of closing. A K100K deal at 40% counts as K40K.",
  },
  grade: {
    term: "Grade",
    name: "Deal grade",
    definition:
      "Platinum, Gold, Silver or Bronze, from the deal score (0 to 100): stage, buying committee, engagement, competition and budget together. Platinum deals are the most likely to close.",
  },
  health: {
    term: "Health",
    name: "Health score",
    definition:
      "How healthy the relationship is, from the account's lifecycle stage, lowered by each open escalation.",
  },
  commit: {
    term: "Likely",
    name: "Likely (commit forecast)",
    definition:
      "The weighted value of open Gold and Platinum deals: the money we are confident will close. Sales teams call this the commit.",
  },
  bestCase: {
    term: "Possible",
    name: "Possible (best case forecast)",
    definition:
      "The weighted value of every open deal: Likely plus what could close if things go well. Sales teams call this the best case.",
  },
  winRate: {
    term: "Win rate",
    name: "Win rate",
    definition: "Of the deals closed, the share we won.",
  },
  vsi: {
    term: "VSI",
    name: "Vertical sector intelligence",
    definition: "How each industry sector is performing for us: revenue, deals and growth.",
  },
} as const;

export type TermKey = keyof typeof GLOSSARY;

const EXTRA_NAMES: Partial<Record<TermKey, readonly string[]>> = {
  keyAccounts: ["abm", "account based marketing", "key account"],
  weighted: ["weighted pipeline", "weighted value"],
  grade: ["deal grade", "platinum", "gold", "silver", "bronze"],
  engagement: ["engagement score"],
  health: ["health score", "account health"],
  tier: ["tier 1", "tier 2", "tier 3", "tiers"],
};

const words = (s: string) =>
  ` ${s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()} `;

/** The glossary term a question names ("what is ARR?"), longest name first; null when none. */
export function findTerm(question: string): TermKey | null {
  const q = words(question);
  let best: { key: TermKey; len: number } | null = null;
  for (const key of Object.keys(GLOSSARY) as TermKey[]) {
    const g = GLOSSARY[key];
    for (const n of [g.term, g.name, ...(EXTRA_NAMES[key] ?? [])]) {
      const w = words(n);
      if (q.includes(w) && (!best || w.length > best.len)) best = { key, len: w.length };
    }
  }
  return best?.key ?? null;
}

/** The glossary as plain text, for Brutus's instructions. */
export function glossaryText(): string {
  return Object.values(GLOSSARY)
    .map((g) => `- ${g.term}${g.name !== g.term ? ` (${g.name})` : ""}: ${g.definition}`)
    .join("\n");
}

/** The B2B words the definitions above are written in, and the record type each one names. */
const DEFINITION_WORDS: readonly [RegExp, NounKey, "one" | "many"][] = [
  [/\baccounts\b/gi, "account", "many"],
  [/\baccount\b/gi, "account", "one"],
  [/\bdeals\b/gi, "deal", "many"],
  [/\bdeal\b/gi, "deal", "one"],
  [/\bcontracts\b/gi, "contract", "many"],
  [/\bcontract\b/gi, "contract", "one"],
];

/**
 * E20-09: a definition in the organisation's words. Only record types the organisation names
 * differently from B2B are swapped, so a B2B organisation reads the text unchanged.
 */
export function inOrganisationWords(text: string, v: Vocabulary): string {
  let out = text;
  for (const [pattern, noun, form] of DEFINITION_WORDS) {
    const target = v.nouns[noun][form];
    if (target === B2B_NOUNS[noun][form]) continue;
    out = out.replace(pattern, (m) =>
      m[0] === m[0].toUpperCase() ? target : target.charAt(0).toLowerCase() + target.slice(1),
    );
  }
  return out;
}
