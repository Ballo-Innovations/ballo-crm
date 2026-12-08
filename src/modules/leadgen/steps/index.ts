// leadgen module - runs the intake steps in order: triage, enrich, score, assign (spec section
// 1). A step that throws or runs out of time is recorded as a failure and skipped; the lead is
// still saved with what the other steps did.

import { UNKNOWN_COMPANY } from "@/modules/pipeline/intake/service";

import { fillEnrichment } from "../service";
import { assignStep } from "./assign";
import { enrichStep } from "./enrich";
import { scoreStep } from "./score";
import { triageStep } from "./triage";
import type { StepContext, StepFailure, StepLead, StepName, StepPatches, Steps } from "./types";

export const STEP_ORDER: readonly StepName[] = ["triage", "enrich", "score", "assign"];

export const DEFAULT_STEPS: Steps = {
  triage: triageStep,
  enrich: enrichStep,
  score: scoreStep,
  assign: assignStep,
};

class StepTimeout extends Error {
  constructor(step: StepName, ms: number) {
    super(`${step} took longer than ${ms} ms`);
  }
}

/** Runs one step against its time limit; the step's signal is aborted when time runs out. */
async function withTimeout<T>(
  step: StepName,
  ms: number,
  work: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new StepTimeout(step, ms));
    }, ms);
  });
  try {
    return await Promise.race([work(controller.signal), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** The lead with one step's patch applied. Each step may change only its own fields. */
export function applyPatch<N extends StepName>(
  lead: StepLead,
  name: N,
  patch: StepPatches[N],
): StepLead {
  switch (name) {
    case "triage": {
      const p = patch as StepPatches["triage"];
      return {
        ...lead,
        ...(p.triage !== undefined && { triage: p.triage }),
        ...(p.enrichment && { enrichment: fillEnrichment(lead.enrichment, p.enrichment) }),
        ...(p.company?.trim() && lead.company === UNKNOWN_COMPANY && { company: p.company.trim() }),
        ...(p.status === "REJECTED" && {
          status: "REJECTED",
          rejectedReason: p.rejectedReason?.trim() || "Turned down by triage",
        }),
      };
    }
    case "enrich": {
      const p = patch as StepPatches["enrich"];
      const next: StepLead = {
        ...lead,
        ...(p.enrichment && { enrichment: fillEnrichment(lead.enrichment, p.enrichment) }),
      };
      for (const field of ["sector", "email", "phone", "contactName"] as const) {
        const value = p.fill?.[field];
        if (value && !next[field]) Object.assign(next, { [field]: value });
      }
      return next;
    }
    case "score": {
      const p = patch as StepPatches["score"];
      return {
        ...lead,
        ...(p.fitScore !== undefined && {
          fitScore: p.fitScore === null ? null : Math.max(0, Math.min(100, Math.round(p.fitScore))),
        }),
        ...(p.grade !== undefined && { grade: p.grade }),
        ...(p.fitFactors !== undefined && { fitFactors: p.fitFactors }),
      };
    }
    default: {
      const p = patch as StepPatches["assign"];
      return {
        ...lead,
        ...(p.ownerId !== undefined && { ownerId: p.ownerId }),
        ...(p.slaDueAt !== undefined && { slaDueAt: p.slaDueAt }),
      };
    }
  }
}

/**
 * Runs triage, enrich, score and assign in that order. Never throws: a failing step is skipped
 * and listed in `failures`, for the caller to log.
 */
export async function runSteps(
  lead: StepLead,
  ctx: Omit<StepContext, "signal">,
  steps: Steps = DEFAULT_STEPS,
): Promise<{ lead: StepLead; failures: StepFailure[] }> {
  let current = lead;
  const failures: StepFailure[] = [];
  for (const name of STEP_ORDER) {
    const step = steps[name];
    try {
      const patch = await withTimeout(name, step.timeoutMs, (signal) =>
        (step.run as (l: StepLead, c: StepContext) => Promise<StepPatches[typeof name]>)(current, {
          ...ctx,
          signal,
        }),
      );
      current = applyPatch(current, name, patch);
      if (name === "enrich") {
        for (const key of (patch as StepPatches["enrich"]).failedEnrichers ?? []) {
          failures.push({ step: "enrich", error: `Enricher ${key} failed and was skipped.` });
        }
      }
    } catch (err) {
      failures.push({ step: name, error: err instanceof Error ? err.message : String(err) });
    }
  }
  return { lead: current, failures };
}
