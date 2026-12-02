// leadgen step 4 of 4: assign (spec section 1, step 8). E13-18 fills it in: an owner from the
// rules table (first match wins) and the first-response deadline. Until then it changes
// nothing, so the owner ingestLead found (the account's owner, else the sending rep) stands.

import type { LeadStep } from "./types";

export const assignStep: LeadStep<"assign"> = {
  name: "assign",
  timeoutMs: 5_000,
  async run() {
    return {};
  },
};
