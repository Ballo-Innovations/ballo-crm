// industry module - reads (E20-02). One organisation's words and features.

import "server-only";

import { cache } from "react";

import { goalUnitOf } from "@/lib/goal-unit";
import { organisationIndustryRow } from "@/lib/organisation";

import { cleanFeatures, parseOverrides, resolveVocabulary } from "./service";
import type { FeatureKey, IndustrySettings, IndustryView } from "./types";

/** The stored settings, cleaned: an unknown feature or a bad override is dropped, not thrown. */
export const getIndustrySettings = cache(
  async (organisationId: string): Promise<IndustrySettings> => {
    const row = await organisationIndustryRow(organisationId);
    return {
      pack: row.industryPack,
      serves: row.serves,
      goalUnit: goalUnitOf(row) ?? null,
      description: row.industry ?? "",
      overrides: parseOverrides(row.vocabulary),
      disabledFeatures: cleanFeatures(row.disabledFeatures),
    };
  },
);

/** What the app needs: the resolved words and the switched-off features. Once per request. */
export const getIndustryView = cache(async (organisationId: string): Promise<IndustryView> => {
  const s = await getIndustrySettings(organisationId);
  return {
    pack: s.pack,
    serves: s.serves,
    vocabulary: resolveVocabulary(s.pack, s.overrides),
    disabledFeatures: s.disabledFeatures,
  };
});

/** True when the organisation has this feature switched on. */
export async function featureEnabled(
  organisationId: string,
  feature: FeatureKey,
): Promise<boolean> {
  return !(await getIndustrySettings(organisationId)).disabledFeatures.includes(feature);
}
