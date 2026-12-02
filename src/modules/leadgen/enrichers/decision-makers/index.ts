// leadgen enricher "decision-makers". E13-39: public business contacts in the roles a table lists,
// from the company's own pages.
// Shipped as a stub by E13-03: it finds nothing until its ticket fills it in. Its ticket edits
// only this folder.

import type { Enricher } from "../types";

export const decisionMakersEnricher: Enricher = {
  key: "decision-makers",
  async run() {
    return {};
  },
};
