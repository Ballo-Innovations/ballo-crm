"use client";

import { useMemo } from "react";

import { useVocabulary } from "@/components/industry/industry-provider";
import { useStageConfig } from "@/components/pipeline/stage-settings";
import { CAMPAIGN_PLAYS } from "@/modules/campaigns/service";
import { mergeFieldLabels, playTitleIn, type FieldLabels } from "@/modules/templates/service";

export type TemplateWords = {
  /** Each merge field's name in the organisation's words ("First name", "Family"). */
  labels: FieldLabels;
  /** The campaign plays a template can be written for, titled in the organisation's words. */
  plays: readonly { key: string; title: string }[];
  playName: (key: string | null) => string | null;
  /** The organisation's stages, in its own names. */
  stages: readonly { key: string; name: string }[];
  stageName: (key: string | null) => string | null;
};

/** The words the Templates screens use, from the organisation's vocabulary and stages. */
export function useTemplateWords(): TemplateWords {
  const vocabulary = useVocabulary();
  const config = useStageConfig();
  return useMemo(() => {
    const plays = CAMPAIGN_PLAYS.map((p) => ({
      key: p.key,
      title: playTitleIn(p.title, vocabulary),
    }));
    const stages = config.map((s) => ({ key: String(s.stage), name: s.name }));
    return {
      labels: mergeFieldLabels(vocabulary),
      plays,
      playName: (key) => (key ? (plays.find((p) => p.key === key)?.title ?? key) : null),
      stages,
      stageName: (key) => (key ? (stages.find((s) => s.key === key)?.name ?? key) : null),
    };
  }, [vocabulary, config]);
}
