// leadgen enricher "company-profile". E13-29: a company profile from the lead's email domain or
// website (sector, size, town, services), each value with its page and quote.
// Shipped as a stub by E13-03: it finds nothing until its ticket fills it in. Its ticket edits
// only this folder.

import type { Enricher } from "../types";

export const companyProfileEnricher: Enricher = {
  key: "company-profile",
  async run() {
    return {};
  },
};
