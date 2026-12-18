// enquiry module - the public enquiry page (`/enquiry?org=<slug>`, page review option C): WhatsApp
// first, then "call me back" or "email us". A call request becomes a lead and a CALL task for the
// lead's owner; from the confirmation the visitor adds a note for the caller, changes the number
// or cancels the call without signing in, with a signed token (token.ts). Types and schemas only;
// safe to import in the browser.

import { z } from "zod";

/** How the visitor wants us to get back to them. */
export const REPLY_PATHS = ["call", "email"] as const;
export type ReplyPath = (typeof REPLY_PATHS)[number];

/** When a call suits them. */
export const CALL_TIMES = ["ASAP", "AFTERNOON", "MORNING"] as const;
export type CallTime = (typeof CALL_TIMES)[number];

/** Opening hours in the organisation's time zone, in whole hours. */
export type OfficeHours = { openHour: number; closeHour: number; weekends: boolean };

/** When we call: by `dueAt` (as soon as we can), or between `dueAt` and `until`. */
export type Slot = { when: CallTime; dueAt: Date; until: Date | null };

/** A slot as it travels to the browser. */
export type SlotView = { when: CallTime; dueAt: string; until: string | null };

/** The page's words for one organisation: its pack and who it serves decide them. */
export type EnquiryWords = {
  /** The heading: "Talk to our team", "Ask about admissions". */
  title: string;
  /** Under the heading, when a WhatsApp number is connected and when none is. */
  sub: string;
  subNoWhatsApp: string;
  /** What the tick box offers: "news and offers", "news and open day invitations". */
  consent: string;
  /** Who answers and where the details are kept, for the privacy note. */
  team: string;
  records: string;
  /** The first WhatsApp message, after "Hello <organisation>, ". */
  ask: string;
  nameHint: string;
  emailHint: string;
  /** The company field's label; null when the organisation serves people, not companies. */
  company: string | null;
  companyHint: string;
  /** Schools ask for the grade instead of a company. */
  grades: boolean;
  messageHint: string;
  noteHint: string;
  /** "What we keep" in the privacy note. */
  keeps: string;
};

/** What the page shows, read on the server. */
export type EnquiryView = {
  /** The organisation's name; "BalloCRM" on BalloCRM's own sales form. */
  name: string;
  /** BalloCRM's own sales form (no `?org=`). */
  platform: boolean;
  /** Suspended, read-only or its website form switched off: nothing is taken here. */
  closed: boolean;
  /** The connected WhatsApp number (E.164), or null when none is connected. */
  whatsapp: string | null;
  responseMinutes: number;
  hours: OfficeHours;
  /** Whether the organisation set its hours (the WhatsApp bot's office hours). */
  hoursSet: boolean;
  timeZone: string;
  words: EnquiryWords;
  /** The server's clock when the page was made, so the first render matches in the browser. */
  now: string;
};

/** What the visitor is told after sending. `token` is null when there is nothing to change. */
export type EnquiryReceipt =
  | { path: "email"; replyBy: string; email: string }
  | { path: "call"; slot: SlotView; phone: string; name: string; token: string | null };

/** The answer to a change made from the confirmation. */
export type CallbackResult =
  | { ok: true; slot?: SlotView; phone?: string; name?: string }
  | { ok: false; code: string; message: string; fields?: Record<string, string> };

/** The caller reads it before calling: short, one line. */
export const CALLBACK_NOTE_MAX = 300;

/** The visitor's note for the caller; empty takes it away. */
export const callbackNoteSchema = z.object({
  note: z.preprocess(
    (v) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : ""),
    z.string().max(CALLBACK_NOTE_MAX, "Keep the note under 300 characters."),
  ),
});

/** A token from the confirmation; its signature is checked by `verifyCallbackToken`. */
export const callbackTokenSchema = z
  .string({ error: "This page has expired." })
  .trim()
  .min(10, "This page has expired.")
  .max(2000, "This page has expired.");
