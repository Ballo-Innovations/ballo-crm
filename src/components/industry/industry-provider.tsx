"use client";

import { createContext, useContext } from "react";

import { DEFAULT_VOCABULARY, word, organisationFieldWord } from "@/modules/industry/service";
import type { FeatureKey, IndustryView, NounKey, Vocabulary } from "@/modules/industry/types";

const IndustryContext = createContext<IndustryView>({
  pack: "b2b",
  vocabulary: DEFAULT_VOCABULARY,
  disabledFeatures: [],
  serves: "ORGANISATIONS",
});

/**
 * The organisation's words and switched-off features (E20-04, E20-06) for client components.
 * Loaded once in the app layout. Outside it (the kit page, public pages) the B2B words apply.
 */
export function IndustryProvider({
  view,
  children,
}: {
  view: IndustryView;
  children: React.ReactNode;
}) {
  return <IndustryContext.Provider value={view}>{children}</IndustryContext.Provider>;
}

export function useIndustry(): IndustryView {
  return useContext(IndustryContext);
}

/** The organisation's words: `useVocabulary().labels.tier.TIER1`. */
export function useVocabulary(): Vocabulary {
  return useContext(IndustryContext).vocabulary;
}

/** A word-picker bound to the organisation: `w("account", { plural: true })`. */
export function useWord(): (noun: NounKey, opts?: { plural?: boolean; lower?: boolean }) => string {
  const v = useVocabulary();
  return (noun, opts) => word(v, noun, opts);
}

/** The lead form's organisation field label ("Company" for B2B). */
export function useOrganisationFieldWord(): string {
  return organisationFieldWord(useVocabulary());
}

/** False when the organisation switched this feature off. */
export function useFeature(feature: FeatureKey): boolean {
  return !useContext(IndustryContext).disabledFeatures.includes(feature);
}
