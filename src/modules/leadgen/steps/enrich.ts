// leadgen step 2 of 4: enrich (spec section 1, step 6). Runs every enricher registered in
// ../enrichers (one folder each), one after another. An enricher that throws is skipped and the
// others still run. Values only fill what is empty: a rep's own entry is never overwritten.

import { ENRICHERS } from "../enrichers";
import type { Enricher } from "../enrichers/types";
import { fillEnrichment } from "../service";
import type { EnrichPatch, LeadStep, StepContext, StepLead } from "./types";

const FILLABLE = ["sector", "email", "phone", "contactName"] as const;

/** Runs the enrichers in order; each sees what the ones before it found. */
export async function runEnrichers(
  enrichers: readonly Enricher[],
  lead: Readonly<StepLead>,
  ctx: StepContext,
): Promise<EnrichPatch> {
  let current: StepLead = { ...lead };
  const failed: string[] = [];
  for (const enricher of enrichers) {
    try {
      const found = await enricher.run(current, ctx);
      if (found.enrichment && Object.keys(found.enrichment).length) {
        current = { ...current, enrichment: fillEnrichment(current.enrichment, found.enrichment) };
      }
      for (const field of FILLABLE) {
        const value = found.fill?.[field];
        if (value && !current[field]) current = { ...current, [field]: value };
      }
    } catch {
      failed.push(enricher.key);
    }
  }
  const patch: EnrichPatch = {};
  if (current.enrichment !== lead.enrichment) patch.enrichment = current.enrichment;
  const fill: NonNullable<EnrichPatch["fill"]> = {};
  for (const field of FILLABLE) {
    if (current[field] !== lead[field]) Object.assign(fill, { [field]: current[field] });
  }
  if (Object.keys(fill).length) patch.fill = fill;
  if (failed.length) patch.failedEnrichers = failed;
  return patch;
}

export const enrichStep: LeadStep<"enrich"> = {
  name: "enrich",
  timeoutMs: 30_000,
  run: (lead, ctx) => runEnrichers(ENRICHERS, lead, ctx),
};
