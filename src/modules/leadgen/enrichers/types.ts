// leadgen module - the enricher interface (spec section 1, step 6). One folder per enricher
// under src/modules/leadgen/enrichers/, registered in ./index.ts; the enrich step runs them all.

import type { EnrichPatch, StepContext, StepLead } from "../steps/types";

export type Enricher = {
  /** The folder name: company-profile, tender-document, decision-makers. */
  key: string;
  /**
   * What it found, each value with its page and quote. Only empty fields are filled; return {}
   * when there is nothing to add or the lead is not one this enricher reads.
   */
  run(
    lead: Readonly<StepLead>,
    ctx: StepContext,
  ): Promise<Pick<EnrichPatch, "enrichment" | "fill">>;
};
