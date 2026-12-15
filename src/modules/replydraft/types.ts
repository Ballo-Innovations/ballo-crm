// replydraft module - shapes (E16-03).

import { z } from "zod";

import type { AnswerSource } from "@/modules/answers/service";

export const draftRequestSchema = z.object({
  contactId: z.string({ error: "Pick a conversation." }).trim().min(1).max(64),
  channel: z.enum(["sms", "email", "whatsapp"]),
  /** Ask Brutus again instead of reading the cached draft. */
  regenerate: z.boolean().optional().default(false),
});
export type DraftRequest = z.input<typeof draftRequestSchema>;

export type ReplyDraft = {
  /** The email subject or WhatsApp title, when the channel has one. */
  subject: string | null;
  body: string;
  /** True when Brutus wrote it; false for a template or the holding reply. */
  ai: boolean;
  /** Why this is not a Brutus draft, for the rep. Null when it is. */
  note: string | null;
  /** The sheets and cards the draft was written from. */
  sources: AnswerSource[];
};
