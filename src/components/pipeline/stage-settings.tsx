"use client";

import { createContext, useContext } from "react";

import { DEFAULT_STAGE_CONFIG, stageName } from "@/modules/pipeline/service";
import type { StageConfig, StageKey } from "@/modules/pipeline/types";

/**
 * The signed-in organisation's stage settings (ADR-005) for client components: its names for
 * the stages, their win probabilities and which open stages it uses. Loaded once in the app
 * layout. Outside the provider (the kit page, tests) the defaults apply.
 */
const StageSettingsContext = createContext<StageConfig>(DEFAULT_STAGE_CONFIG);

export function StageSettingsProvider({
  config,
  children,
}: {
  config: StageConfig;
  children: React.ReactNode;
}) {
  return <StageSettingsContext.Provider value={config}>{children}</StageSettingsContext.Provider>;
}

export function useStageConfig(): StageConfig {
  return useContext(StageSettingsContext);
}

/** A stage's name in the signed-in organisation (E12-17), for a key held on a record. */
export function StageName({ stage }: { stage: StageKey }) {
  return <>{stageName(useStageConfig(), stage)}</>;
}
