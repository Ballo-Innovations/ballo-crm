// leadgen source `telephony` (E13-23): the pure side. A call event from the telephony adapter
// (its mock, or the provider's webhook once one is set) becomes an intake item: an inbound or
// missed call from a number we can read. Withheld numbers and our own outbound calls make
// nothing. Whether the number is a contact, an open lead or new is ingestLead's decision.

import { z } from "zod";

import { normalizePhone } from "@/modules/accounts/phone";
import type { IntakeItem } from "@/modules/pipeline/intake/types";

/** One call as the adapter reports it. Unknown fields are kept out of the item. */
export const callEventSchema = z.looseObject({
  id: z.union([z.string().trim().min(1), z.number()]).transform(String),
  direction: z.enum(["inbound", "outbound"]).default("inbound"),
  from: z.string().nullish(),
  to: z.string().nullish(),
  startedAt: z.string().refine((v) => !Number.isNaN(Date.parse(v)), "Not a date."),
  answered: z.boolean().default(false),
  durationSeconds: z.number().int().min(0).nullish(),
  /** The rep who took the call, by their sign-in email, when the provider knows it. */
  agentEmail: z.string().trim().email().nullish(),
});
export type CallEvent = z.output<typeof callEventSchema>;

/** What carriers put in place of a hidden caller id. */
const WITHHELD = new Set([
  "anonymous",
  "withheld",
  "private",
  "restricted",
  "unknown",
  "unavailable",
  "blocked",
  "hidden",
]);

/** The caller's number in E.164, or null when it is withheld or cannot be read. */
export function callerNumber(from: string | null | undefined): string | null {
  const raw = from?.trim() ?? "";
  if (!raw || WITHHELD.has(raw.toLowerCase())) return null;
  return normalizePhone(raw);
}

/** The line kept on the lead: missed or answered, when, and for how long. */
export function callSummary(event: CallEvent): string {
  const at = new Date(event.startedAt).toISOString().replace(".000Z", "Z");
  if (!event.answered) return `Missed call at ${at}.`;
  const secs = event.durationSeconds ?? 0;
  const length = secs >= 60 ? `${Math.round(secs / 60)} min` : `${secs} s`;
  return `Answered call at ${at}, ${length}.`;
}

/** The events of one delivery: `{events: [...]}`, a list, or one event. */
function eventsOf(payload: unknown): unknown[] {
  if (Array.isArray(payload)) return payload;
  if (payload && typeof payload === "object") {
    const events = (payload as { events?: unknown }).events;
    if (Array.isArray(events)) return events;
    return [payload];
  }
  throw new Error("Expected a call event or a list of them.");
}

/** One call event to an item, or null for a call that makes no lead. */
export function callItem(event: CallEvent): IntakeItem | null {
  if (event.direction !== "inbound") return null;
  const phone = callerNumber(event.from);
  if (!phone) return null;
  return {
    channel: "PHONE",
    channelRef: `call:${event.id}`,
    phone,
    message: callSummary(event),
    // The person called us (spec section 4), but a bare number names no one: no confidence is
    // stated, so the lead is New like the other inbound channels, not held for review.
    takenByEmail: event.answered ? (event.agentEmail ?? null) : null,
    raw: {
      callId: event.id,
      from: phone,
      startedAt: event.startedAt,
      answered: event.answered,
      durationSeconds: event.durationSeconds ?? null,
      agentEmail: event.agentEmail ?? null,
    },
  };
}

/** A delivery to intake items. A malformed event fails the delivery, so it can be retried. */
export function parseCallEvents(payload: unknown): IntakeItem[] {
  return eventsOf(payload)
    .map((e) => callItem(callEventSchema.parse(e)))
    .filter((i): i is IntakeItem => i !== null);
}
