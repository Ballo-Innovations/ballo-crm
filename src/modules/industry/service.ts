// industry module - an organisation's own words and features (E20, ADR-007).
//
// Pure business logic - no DB access, no I/O. Unit tests live next to this file.

import { LIFECYCLE_LABEL, TIER_LABEL } from "@/modules/accounts/types";
import {
  OPTIONAL_FACTORS,
  type OptionalFactor,
  type ScoringProfile,
} from "@/modules/intelligence/types";
import { ENGAGEMENT_TYPE_LABEL } from "@/modules/engagement/types";
import {
  COMMITTEE_ROLE_LABEL,
  LOST_STAGE,
  WON_STAGE,
  type StageRow,
} from "@/modules/pipeline/types";

import { B2B_NOUNS, DEFAULT_PACK, PACKS, type IndustryPack } from "./packs";
import {
  FEATURE_KEYS,
  FEATURES,
  LABEL_GROUPS,
  NOUN_KEYS,
  vocabularyOverridesSchema,
  type FeatureKey,
  type LabelGroup,
  type LabelGroups,
  type NounKey,
  type Vocabulary,
  type VocabularyOverrides,
} from "./types";

/** The labels the app always had: the B2B pack's lists. */
const B2B_LABELS: LabelGroups = {
  engagementType: ENGAGEMENT_TYPE_LABEL,
  tier: TIER_LABEL,
  lifecycle: LIFECYCLE_LABEL,
  committeeRole: COMMITTEE_ROLE_LABEL,
};

/** The pack with this key; an unknown or missing key is the B2B pack. */
export function packFor(key: string | null | undefined): IndustryPack {
  return PACKS.find((p) => p.key === key) ?? PACKS.find((p) => p.key === DEFAULT_PACK)!;
}

export function isPackKey(key: string): boolean {
  return PACKS.some((p) => p.key === key);
}

/** Stored overrides that fail the schema count as none, so a bad row never breaks a page. */
export function parseOverrides(raw: unknown): VocabularyOverrides {
  const parsed = vocabularyOverridesSchema.safeParse(raw ?? {});
  return parsed.success ? parsed.data : {};
}

function mergeLabels<G extends LabelGroup>(
  group: G,
  ...layers: (Partial<LabelGroups[G]> | undefined)[]
): LabelGroups[G] {
  const out = { ...B2B_LABELS[group] };
  for (const layer of layers) {
    for (const [value, label] of Object.entries(layer ?? {}) as [string, string | undefined][]) {
      if (label) (out as Record<string, string>)[value] = label;
    }
  }
  return out;
}

/**
 * The words the app uses for one organisation: the B2B words, then its pack's, then its own
 * changes. Every noun and every list value always has a word.
 */
export function resolveVocabulary(
  packKey: string | null | undefined,
  overrides: VocabularyOverrides = {},
): Vocabulary {
  const pack = packFor(packKey);
  const nouns = Object.fromEntries(
    NOUN_KEYS.map((key) => {
      const own = overrides.nouns?.[key];
      const base = pack.nouns[key] ?? B2B_NOUNS[key];
      return [key, { one: own?.one || base.one, many: own?.many || base.many }];
    }),
  ) as Vocabulary["nouns"];
  const labels = Object.fromEntries(
    LABEL_GROUPS.map((g) => [g, mergeLabels(g, pack.labels?.[g], overrides.labels?.[g])]),
  ) as unknown as LabelGroups;
  return { kind: overrides.kind || pack.name, nouns, labels };
}

/** The B2B vocabulary: for pages outside any organisation and for tests. */
export const DEFAULT_VOCABULARY: Vocabulary = resolveVocabulary(DEFAULT_PACK);

/**
 * A record type's word. `plural` for the many form; `lower` for the middle of a sentence
 * ("New household", "3 households").
 */
export function word(
  v: Vocabulary,
  noun: NounKey,
  opts: { plural?: boolean; lower?: boolean } = {},
): string {
  const w = opts.plural ? v.nouns[noun].many : v.nouns[noun].one;
  return opts.lower ? lowerFirst(w) : w;
}

/** Lower-cases the first letter unless the word is an acronym ("SMS", "NGO"). */
function lowerFirst(w: string): string {
  if (w.length > 1 && w[1] === w[1].toUpperCase() && /[A-Z]/.test(w[1])) return w;
  return w.charAt(0).toLowerCase() + w.slice(1);
}

/** Only known feature keys, each once. */
export function cleanFeatures(raw: readonly string[] | null | undefined): FeatureKey[] {
  const known = new Set<string>(FEATURE_KEYS);
  return [...new Set((raw ?? []).filter((f) => known.has(f)))] as FeatureKey[];
}

/** The score factor a switched-off feature takes with it: nobody can fill it in any more. */
const FEATURE_FACTOR: Partial<Record<FeatureKey, OptionalFactor>> = {
  buyingCommittee: "committee",
  competitors: "competitor",
};

/**
 * E22-07 (ADR-011): the scoring profile of one organisation. A factor is left out when its
 * pack says it does not apply to that kind of establishment, or when the organisation switched
 * off the feature that feeds it. The B2B pack with every feature on leaves nothing out, which
 * is the scoring spec's formula exactly.
 */
export function scoringProfileFor(
  packKey: string | null | undefined,
  disabledFeatures: readonly string[] | null | undefined,
): ScoringProfile {
  const off = new Set<OptionalFactor>(packFor(packKey).scoringOff ?? []);
  for (const feature of cleanFeatures(disabledFeatures)) {
    const factor = FEATURE_FACTOR[feature];
    if (factor) off.add(factor);
  }
  return { off: OPTIONAL_FACTORS.filter((f) => off.has(f)) };
}

/** The feature an app path belongs to, or null when it belongs to none. */
export function featureForPath(path: string): FeatureKey | null {
  const clean = path.split(/[?#]/)[0].replace(/\/+$/, "") || "/";
  for (const key of FEATURE_KEYS) {
    if (FEATURES[key].paths.some((p) => clean === p || clean.startsWith(`${p}/`))) return key;
  }
  // The key accounts tab lives on the accounts page as ?tab=abm.
  if (clean === "/accounts" && /[?&]tab=abm(&|$)/.test(path)) return "keyAccounts";
  return null;
}

/** False when the path belongs to a feature the organisation switched off. */
export function pathEnabled(path: string, disabled: readonly FeatureKey[]): boolean {
  const feature = featureForPath(path);
  return !feature || !disabled.includes(feature);
}

/**
 * The pack an organisation's own description suggests, by its keywords: the pack with the most
 * matches, B2B on a tie or none.
 */
export function matchPack(text: string): string {
  const hay = ` ${text.toLowerCase()} `;
  let best = DEFAULT_PACK;
  let bestScore = 0;
  for (const pack of PACKS) {
    const score = pack.keywords.filter((k) => hay.includes(k)).length;
    if (score > bestScore) {
      best = pack.key;
      bestScore = score;
    }
  }
  return best;
}

/**
 * A pack's stages as the stage settings take them: new open stages (no key yet), then won and
 * lost with the pack's names.
 */
export function packStages(pack: IndustryPack): StageRow[] {
  return [
    ...pack.stages.map((s) => ({ stage: null, name: s.name, probability: s.probability })),
    { stage: WON_STAGE, name: pack.won, probability: 1 },
    { stage: LOST_STAGE, name: pack.lost, probability: 0 },
  ];
}

/** A short line for Brutus: what kind of establishment this is and what it calls things. */
export function vocabularyPromptLine(v: Vocabulary): string {
  const words = NOUN_KEYS.filter((k) => k !== "engagement")
    .map((k) => `${B2B_NOUNS[k].many.toLowerCase()} are called "${v.nouns[k].many}"`)
    .join(", ");
  return `This organisation is ${withArticle(v.kind.toLowerCase())}. In its CRM ${words}. Use its words, not sales jargon it does not use.`;
}

/**
 * What a lead's organisation field is called: "Company" for B2B (as it always was), else the
 * organisation's own word for an account ("Household", "Family").
 */
export function organisationFieldWord(v: Vocabulary): string {
  return v.nouns.account.one === "Account" ? "Company" : v.nouns.account.one;
}

/**
 * "a" or "an" before a word, by how it starts when said aloud: "an enquiry", "a household",
 * "a university", "an NGO".
 */
export function withArticle(w: string): string {
  const spelled = /^[A-Z]{2,}\b/.test(w);
  const vowel = spelled
    ? /^[AEFHILMNORSX]/.test(w)
    : /^[aeiou]/i.test(w) && !/^(uni|use|usu|uti|eu|one\b|once)/i.test(w);
  return `${vowel ? "an" : "a"} ${w}`;
}

/** The words that differ from the pack's: what is stored. */
export function overridesFromVocabulary(pack: string, v: Vocabulary): VocabularyOverrides {
  const base = resolveVocabulary(pack);
  const nouns: NonNullable<VocabularyOverrides["nouns"]> = {};
  for (const k of NOUN_KEYS) {
    const one = v.nouns[k].one.trim();
    const many = v.nouns[k].many.trim();
    const n: { one?: string; many?: string } = {};
    if (one && one !== base.nouns[k].one) n.one = one;
    if (many && many !== base.nouns[k].many) n.many = many;
    if (n.one || n.many) nouns[k] = n;
  }
  const labels: Record<string, Record<string, string>> = {};
  for (const g of LABEL_GROUPS) {
    for (const [value, label] of Object.entries(v.labels[g])) {
      const clean = label.trim();
      if (clean && clean !== (base.labels[g] as Record<string, string>)[value]) {
        (labels[g] ??= {})[value] = clean;
      }
    }
  }
  const kind = v.kind.trim();
  return {
    ...(kind && kind !== base.kind ? { kind } : {}),
    ...(Object.keys(nouns).length ? { nouns } : {}),
    ...(Object.keys(labels).length ? { labels: labels as VocabularyOverrides["labels"] } : {}),
  };
}
