// leadgen step 1 of 4: triage (spec section 1, step 5). E13-28 fills it in: label every inbound
// message as sales, support, supplier, job seeker or spam, and save non-sales as Rejected.
// Until then it changes nothing.

import type { LeadStep } from "./types";

export const triageStep: LeadStep<"triage"> = {
  name: "triage",
  timeoutMs: 10_000,
  async run() {
    return {};
  },
};
