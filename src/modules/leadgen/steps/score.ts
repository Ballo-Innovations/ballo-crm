// leadgen step 3 of 4: score (spec section 6). E13-30 fills it in: a fit score from 0 to 100,
// its grade and factors, from the weights table and the organisation's lead profile.
// Until then it changes nothing.

import type { LeadStep } from "./types";

export const scoreStep: LeadStep<"score"> = {
  name: "score",
  timeoutMs: 5_000,
  async run() {
    return {};
  },
};
