// leadgen module - every enricher, in the order the enrich step runs them. One folder each;
// enrichers.test.ts fails if a folder under this directory is missing from this list, so a new
// enricher cannot be forgotten.

import { companyProfileEnricher } from "./company-profile";
import { decisionMakersEnricher } from "./decision-makers";
import { tenderDocumentEnricher } from "./tender-document";
import type { Enricher } from "./types";

export const ENRICHERS: readonly Enricher[] = [
  companyProfileEnricher,
  tenderDocumentEnricher,
  decisionMakersEnricher,
];
