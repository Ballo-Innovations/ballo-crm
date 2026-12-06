// industry module - an establishment's profile as Brutus drafts it (E20-12, ADR-007): its kind,
// its words, its list labels and the features it does not need. Pure.
//
// Brutus only proposes. Every word is held to the same rules as an admin's own (`wordSchema`)
// and dropped when it fails; only known features and list values survive; an unknown base is
// replaced by the pack the description suggests. Nothing here can make a page unreadable.

import { cleanFeatures, isPackKey, matchPack, packFor } from "./service";
import {
  FEATURE_KEYS,
  FEATURES,
  LABEL_GROUPS,
  NOUN_KEYS,
  vocabularyOverridesSchema,
  servesSchema,
  wordSchema,
  type FeatureKey,
  type VocabularyOverrides,
} from "./types";
import { goalUnitSchema, type GoalUnit } from "@/lib/goal-unit";

import { PACKS } from "./packs";
import { CommitteeRole, EngagementType, Lifecycle, Tier, type Serves } from "@prisma/client";

/** An establishment's profile: the pack it starts from, its own words and switched-off features. */
export type IndustryProfile = {
  pack: string;
  serves: Serves;
  /** E21-02: what a deal counts, or null for money. */
  goalUnit: GoalUnit | null;
  vocabulary: VocabularyOverrides;
  disabledFeatures: FeatureKey[];
};

const LABEL_VALUES = {
  engagementType: Object.values(EngagementType),
  tier: Object.values(Tier),
  lifecycle: Object.values(Lifecycle),
  committeeRole: Object.values(CommitteeRole),
} as const;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** The word if it passes the rules, else undefined. */
function cleanWord(raw: unknown): string | undefined {
  const parsed = wordSchema.safeParse(raw);
  return parsed.success ? parsed.data : undefined;
}

/** The profile when Brutus cannot help: the pack the description suggests, as it is. */
export function templateProfile(description: string): IndustryProfile {
  const pack = matchPack(description);
  return {
    pack,
    serves: packFor(pack).serves,
    goalUnit: null,
    vocabulary: {},
    disabledFeatures: [...packFor(pack).disabledFeatures],
  };
}

/** Takes the profile part of a Brutus reply, keeping only what passes the rules. */
export function acceptProfile(raw: unknown, description: string): IndustryProfile {
  if (!isRecord(raw)) return templateProfile(description);
  const base =
    typeof raw.base === "string" && isPackKey(raw.base) ? raw.base : matchPack(description);

  const vocabulary: VocabularyOverrides = {};
  const kind = cleanWord(raw.kind);
  if (kind) vocabulary.kind = kind;

  if (isRecord(raw.nouns)) {
    const nouns: NonNullable<VocabularyOverrides["nouns"]> = {};
    for (const key of NOUN_KEYS) {
      const n = raw.nouns[key];
      if (!isRecord(n)) continue;
      const one = cleanWord(n.one);
      const many = cleanWord(n.many);
      if (one || many) nouns[key] = { ...(one ? { one } : {}), ...(many ? { many } : {}) };
    }
    if (Object.keys(nouns).length) vocabulary.nouns = nouns;
  }

  if (isRecord(raw.labels)) {
    const labels: Record<string, Record<string, string>> = {};
    for (const group of LABEL_GROUPS) {
      const given = raw.labels[group];
      if (!isRecord(given)) continue;
      const known = new Set<string>(LABEL_VALUES[group]);
      const kept: Record<string, string> = {};
      for (const [value, label] of Object.entries(given)) {
        const w = cleanWord(label);
        if (known.has(value) && w) kept[value] = w;
      }
      if (Object.keys(kept).length) labels[group] = kept;
    }
    if (Object.keys(labels).length) vocabulary.labels = labels;
  }

  const off = Array.isArray(raw.off)
    ? cleanFeatures(raw.off.filter((f): f is string => typeof f === "string"))
    : [...packFor(base).disabledFeatures];

  // Belt and braces: what is stored must pass the stored schema.
  const parsed = vocabularyOverridesSchema.safeParse(vocabulary);
  const serves = servesSchema.safeParse(raw.serves);
  const goalUnit = goalUnitSchema.safeParse(raw.goalUnit);
  return {
    pack: base,
    serves: serves.success ? serves.data : packFor(base).serves,
    goalUnit: goalUnit.success ? goalUnit.data : null,
    vocabulary: parsed.success ? parsed.data : {},
    disabledFeatures: off,
  };
}

/** What Brutus is told about the profile it should send back. */
export function profilePromptLines(): string[] {
  const features = FEATURE_KEYS.map(
    (k) => `${k} (${FEATURES[k].name}: ${FEATURES[k].description})`,
  );
  return [
    "Also propose how the CRM should talk to this organisation, so it reads as if built for it.",
    `"serves": "ORGANISATIONS" when it mainly serves companies or institutions, "PEOPLE" when it serves individuals (members, patients, parents, clients), "BOTH" when it serves both.`,
    `"goalUnit": null when its goals are money (sales, fees, donations); otherwise what it counts as its result, singular and plural, for example {"one":"Member","many":"Members"} for a church or {"one":"Enrolment","many":"Enrolments"} for a school.`,
    `"kind": what it is in a few words (for example "Football club", "Law firm", "Church").`,
    `"base": the closest starting point, one of ${PACKS.map((p) => p.key).join(", ")} ("custom" when none fits).`,
    `"nouns": the word it uses, singular and plural, for each of: ${NOUN_KEYS.join(", ")}. account is the organisation or household it serves, contact a person there, lead a new enquiry or first contact, deal the thing it is working towards with someone, pipeline the journey those go through, product what it offers, contract a signed agreement, engagement an interaction, sector the groups it divides those it serves into, event something people come to (a service, a training, an open day).`,
    `"labels": optional names for fixed lists, by value: engagementType (${Object.values(EngagementType).join(", ")}), tier (${Object.values(Tier).join(", ")}), lifecycle (${Object.values(Lifecycle).join(", ")}).`,
    `"off": the features it would not use, from: ${features.join("; ")}.`,
    "Words: plain, at most 40 characters, letters, digits, spaces and & ' / - only.",
  ];
}
