// leadgen step 1 of 4: triage (E13-28, spec section 1 step 5). Every inbound message lead is
// labelled sales enquiry, support, supplier offer, job seeker or spam: by Brutus
// (`classifyText`) when the plan and key allow, else by the rules table (`triageByRules`).
// A sales enquiry carries on, with the company, town and service its message names
// (`extractStructured`, each value kept only when it is in the message; town and service fall
// back to rules). Anything else is saved as Rejected with its label as the reason; support from a
// known account is also logged on it. Forms, imports and found signals skip triage.
// The Brutus calls and writes live in ./triage-io.ts, loaded only when there is a message.

import type { ExtractionDeps } from "@/lib/extraction-client";

import { triageByRules } from "../ai/service";
import { TRIAGE_KEY, triageOutcome, triageText } from "../service";
import type { Enrichment } from "../types";
import type { LeadStep, TriagePatch } from "./types";

export type TriageDeps = {
  /** Tests pass a fake Brutus (`createFakeBrutus`); the app leaves it out. */
  brutus?: Partial<ExtractionDeps>;
};

export function createTriageStep(deps: TriageDeps = {}): LeadStep<"triage"> {
  return {
    name: "triage",
    timeoutMs: 10_000,
    async run(lead, ctx): Promise<TriagePatch> {
      const text = triageText(lead);
      if (!text) return {};
      const io = await import("./triage-io");
      const decided = (await io.classifyMessage(text, lead, ctx, deps)) ?? triageByRules(text);
      const enrichment: Enrichment = {
        [TRIAGE_KEY]: { value: decided.label, quote: decided.quote, at: ctx.now.toISOString() },
      };
      const outcome = triageOutcome(decided.label, lead);
      if (!outcome.reject) {
        const enquiry = await io.readEnquiry(text, lead, ctx, deps);
        return {
          triage: decided.label,
          enrichment: { ...enquiry.enrichment, ...enrichment },
          ...(enquiry.company && { company: enquiry.company }),
        };
      }
      if (outcome.logOnAccount && lead.accountId) {
        await io.logOnAccount(lead.accountId, text, decided.quote, lead, ctx);
      }
      return {
        triage: decided.label,
        enrichment,
        status: "REJECTED",
        rejectedReason: outcome.reject,
      };
    },
  };
}

export const triageStep = createTriageStep();
