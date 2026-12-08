// leadgen conversations (E13-47): the thread of a lead across every message channel, read and
// answered from the lead drawer and, once converted, the account timeline.

import type { LeadChannel, MessageDirection } from "@prisma/client";
import { z } from "zod";

/** Every channel a lead's thread can hold a message on. */
export const THREAD_CHANNELS = ["WHATSAPP", "FACEBOOK", "INSTAGRAM", "SMS", "EMAIL"] as const;
export type ThreadChannel = (typeof THREAD_CHANNELS)[number];

export const THREAD_CHANNEL_LABEL: Record<ThreadChannel, string> = {
  WHATSAPP: "WhatsApp",
  FACEBOOK: "Messenger",
  INSTAGRAM: "Instagram",
  SMS: "SMS",
  EMAIL: "Email",
};

/**
 * How long after the person's last message a free-form reply may go out on each channel, in
 * hours. WhatsApp, Messenger and Instagram only allow a reply within 24 hours of the person's
 * last message; SMS and email have no window (null).
 */
export const REPLY_WINDOW_HOURS: Record<ThreadChannel, number | null> = {
  WHATSAPP: 24,
  FACEBOOK: 24,
  INSTAGRAM: 24,
  SMS: null,
  EMAIL: null,
};

/**
 * The approved message a channel allows outside its reply window, where it has one. `{name}` is
 * the person's first name and `{organisation}` the organisation's name. Only WhatsApp has one:
 * Messenger and Instagram allow nothing after their window closes.
 */
export const APPROVED_TEMPLATE: Partial<Record<ThreadChannel, string>> = {
  WHATSAPP:
    "Hello {name}, this is {organisation}. You contacted us earlier and we would like to help. Reply to this message to carry on the conversation.",
};

/** Messages shown on one thread, newest last. */
export const THREAD_MESSAGE_LIMIT = 200;
/** How often an open thread asks for new messages, in milliseconds. */
export const THREAD_POLL_MS = 10_000;
export const REPLY_MAX = 2_000;

/** The state of an outbound message as the rep sees it. */
export type DeliveryState = "sending" | "sent" | "failed";

export type ThreadMessage = {
  id: string;
  channel: LeadChannel;
  direction: MessageDirection;
  body: string;
  /** Stored provider status: QUEUED, SENT, DELIVERED, READ or FAILED (outbound only). */
  status: string | null;
  sentAt: Date;
  /** Who sent an outbound message: a person's name, or null for the automatic reply. */
  sentBy: string | null;
  automatic: boolean;
};

export type ReplyWindow =
  { open: true; closesAt: Date | null } | { open: false; reason: string; template: string | null };

export type ConversationView = {
  leadId: string;
  company: string;
  contactName: string;
  messages: ThreadMessage[];
  /** The channel a reply goes out on: the one the person last used. Null when none can. */
  channel: ThreadChannel | null;
  /** Why the rep cannot reply at all (no channel, do-not-contact, not theirs), or null. */
  blocked: string | null;
  window: ReplyWindow | null;
  canReply: boolean;
};

export const replySchema = z
  .object({
    leadId: z.string().trim().min(1).max(40),
    body: z
      .string()
      .trim()
      .max(REPLY_MAX, `Keep it under ${REPLY_MAX} characters.`)
      .optional()
      .default(""),
    /** Send the channel's approved template in place of a free-form reply. */
    template: z.boolean().optional().default(false),
  })
  .refine((v) => v.template || v.body.length > 0, {
    message: "Write a message first.",
    path: ["body"],
  });
export type ReplyInput = z.output<typeof replySchema>;

export const leadIdSchema = z.object({ leadId: z.string().trim().min(1).max(40) });
export const messageIdSchema = z.object({ messageId: z.string().trim().min(1).max(40) });
export const accountIdSchema = z.object({ accountId: z.string().trim().min(1).max(40) });

export type ReplyOutcome = { messageId: string; state: DeliveryState; error: string | null };
