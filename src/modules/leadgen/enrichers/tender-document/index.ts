// leadgen enricher "tender-document". E13-32: reads a linked tender document (scope, value,
// closing date, bid security, eligibility).
// Shipped as a stub by E13-03: it finds nothing until its ticket fills it in. Its ticket edits
// only this folder.

import type { Enricher } from "../types";

export const tenderDocumentEnricher: Enricher = {
  key: "tender-document",
  async run() {
    return {};
  },
};
