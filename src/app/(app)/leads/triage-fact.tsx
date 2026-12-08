import type { LeadTriage } from "@prisma/client";

import { TRIAGE_LABEL } from "@/modules/leadgen/types";

/**
 * How triage labelled a lead's message and the words that decided it (E13-28), for the lead
 * drawers. With no words the rules found nothing either way and kept it as a sales enquiry.
 */
export function TriageFact({ triage }: { triage: { label: LeadTriage; quote: string | null } }) {
  return (
    <span className="flex flex-col gap-0.5">
      <span className="font-semibold">{TRIAGE_LABEL[triage.label]}</span>
      <span className="text-mute text-xs break-words">
        {triage.quote ? (
          <>
            Decided by <q>{triage.quote}</q>
          </>
        ) : (
          "No deciding words, so it was kept as an enquiry"
        )}
      </span>
    </span>
  );
}
