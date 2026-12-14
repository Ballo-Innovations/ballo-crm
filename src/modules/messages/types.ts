// messages module - SMS, email and WhatsApp with customer contacts (E9-10).
// Owner: Dev A | Epic: E9 (docs/04-delivery/03-tickets.csv)
//
// A message is an EngagementEvent with a contact: SMS, EMAIL_OUT, EMAIL_IN or WHATSAPP. So every
// message is on the account timeline and in the engagement log, and /messages groups them into
// one conversation per contact. Direction, delivery status and the provider's message id live in
// `meta`, like E9-06's SMS events. Design: "Messages page" in docs/03-design/01-design-system.md.

import { EngagementType, LeadStatus, Tier, type Grade } from "@prisma/client";
import { z } from "zod";

import type { InboxView } from "@/modules/inbox/service";
import type { StatusFilter } from "@/modules/inbox/types";

import type { StageKey } from "@/modules/pipeline/types";
import type { SectorKey } from "@/modules/sectors/types";

export const MESSAGE_CHANNELS = ["sms", "email", "whatsapp"] as const;
export type MessageChannel = (typeof MESSAGE_CHANNELS)[number];

export const CHANNEL_LABEL: Record<MessageChannel, string> = {
  sms: "SMS",
  email: "Email",
  whatsapp: "WhatsApp",
};

/** The event types that are messages. */
export const MESSAGE_TYPES = [
  EngagementType.SMS,
  EngagementType.EMAIL_OUT,
  EngagementType.EMAIL_IN,
  EngagementType.WHATSAPP,
] as const;

/** The type an outbound message is stored as. */
export const OUTBOUND_TYPE: Record<MessageChannel, EngagementType> = {
  sms: EngagementType.SMS,
  email: EngagementType.EMAIL_OUT,
  whatsapp: EngagementType.WHATSAPP,
};

export type MessageDirection = "in" | "out";
export type MessageStatus = "QUEUED" | "SENT" | "FAILED";

export const STATUS_LABEL: Record<MessageStatus, string> = {
  QUEUED: "Queued",
  SENT: "Sent",
  FAILED: "Failed",
};

/** One SMS part is 160 characters; a longer text is sent in parts of 153 (GSM-7). */
export const SMS_PART = 160;
export const SMS_MULTIPART = 153;
/** Three SMS parts at most, as E9-06 allows. */
export const SMS_MAX = 480;
/** WhatsApp message body limit (BalloAds fits it to a template). */
export const WHATSAPP_MAX = 1024;
/** WhatsApp template headers are short. */
export const WHATSAPP_TITLE_MAX = 60;
export const EMAIL_SUBJECT_MAX = 200;
export const EMAIL_BODY_MAX = 10_000;

/** How many conversations and messages the page reads at most. */
export const CONVERSATION_SCAN_LIMIT = 3_000;
export const THREAD_LIMIT = 200;
export const PICKER_LIMIT = 20;
/** Leads shown under the contacts in the New message picker. */
export const PICKER_LEAD_LIMIT = 5;
/** Accounts offered when adding a contact from the picker. */
export const ACCOUNT_OPTION_LIMIT = 8;

/** A stored message event, as the queries read it. */
export type MessageEventRow = {
  id: string;
  type: EngagementType;
  title: string;
  body: string | null;
  occurredAt: Date;
  meta: unknown;
  contactId: string | null;
};

/** One message in a thread. */
export type ThreadMessage = {
  id: string;
  channel: MessageChannel;
  direction: MessageDirection;
  /** The email subject or WhatsApp title, when there is one. */
  subject: string | null;
  body: string;
  at: Date;
  /** Outbound only: QUEUED, SENT or FAILED; null when not known (older or imported events). */
  status: MessageStatus | null;
  /** The provider's reason when a send failed. */
  error: string | null;
  /** E16-03: the text started as a Brutus draft the rep checked and sent. */
  brutusDraft: boolean;
  /** The sheets and cards that draft was written from. */
  sources: { label: string; detail: string; href: string }[];
};

/** One row in the conversation list. */
export type ConversationRow = {
  contactId: string;
  name: string;
  accountId: string;
  accountName: string;
  lastAt: Date;
  lastChannel: MessageChannel;
  lastDirection: MessageDirection;
  preview: string;
  unread: boolean;
  /** Channels used in this conversation, for the channel filter. */
  channels: MessageChannel[];
  /** E14-09: when the customer's unanswered message arrived; null when we spoke last. */
  waitingSince: Date | null;
};

export type ChannelAvailability = Record<MessageChannel, boolean>;

/** The contact a thread is with, and what it can receive. */
export type ThreadContact = {
  id: string;
  name: string;
  title: string | null;
  phone: string | null;
  email: string | null;
  accountId: string;
  accountName: string;
  channels: ChannelAvailability;
};

export type ContextDeal = {
  id: string;
  name: string;
  stage: StageKey;
  amount: number;
  grade: Grade;
  score: number;
};

export type ContextEvent = { id: string; type: EngagementType; title: string; at: Date };

/** The account panel beside the thread. */
export type AccountContext = {
  id: string;
  name: string;
  sector: SectorKey;
  tier: Tier;
  engagementScore: number;
  deals: ContextDeal[];
  recent: ContextEvent[];
};

export type Thread = {
  contact: ThreadContact;
  messages: ThreadMessage[];
  account: AccountContext;
  /** The channel the composer starts on: the last one used that the contact can receive. */
  defaultChannel: MessageChannel | null;
  /** E16-03: false when the person is on the do-not-contact list, so no draft is offered. */
  canDraft: boolean;
};

/** A contact in the New message picker. */
export type ContactChoice = {
  id: string;
  name: string;
  title: string | null;
  accountName: string;
  channels: ChannelAvailability;
};

/**
 * A lead in the New message picker. Leads are messaged from the lead's own conversation (E13-47,
 * `LeadMessage`), so the picker links there instead of opening a thread here.
 */
export type LeadChoice = {
  id: string;
  contactName: string;
  company: string;
  status: LeadStatus;
  hasPhone: boolean;
  hasEmail: boolean;
  phone: string | null;
  email: string | null;
};

/** What the New message picker finds. */
export type PickerResults = { contacts: ContactChoice[]; leads: LeadChoice[] };

/** An account the person can add a contact to, from the picker. */
export type AccountOption = { id: string; name: string };

export type ChannelFilter = "all" | MessageChannel;

export type MessagesParams = {
  q: string;
  channel: ChannelFilter;
  unread: boolean;
  /** The open conversation: a contact id. */
  contactId: string | null;
  /** E14-09: the inbox view (all, mine, unassigned, team) and status filter. */
  view?: InboxView;
  status?: StatusFilter;
};

const channelFilterSchema = z.enum(["all", ...MESSAGE_CHANNELS]).catch("all");

/** Reads the page's search params; anything unexpected falls back to the default. */
export const messagesParamsSchema = z.object({
  q: z.string().trim().max(100).catch("").default(""),
  channel: channelFilterSchema.default("all"),
  unread: z
    .union([z.literal("1"), z.literal("true")])
    .transform(() => true)
    .catch(false)
    .default(false),
  c: z.string().trim().min(1).max(64).nullable().catch(null).default(null),
});

const id = z.string({ error: "Pick a contact." }).trim().min(1, "Pick a contact.").max(64);

const body = (max: number, what: string) =>
  z
    .string({ error: "Write a message first." })
    .trim()
    .min(1, "Write a message first.")
    .max(max, `Keep the ${what} under ${max.toLocaleString("en-GB")} characters.`);

/** A source shown under a Brutus draft and kept on the sent message (E16-03). */
export const draftSourceSchema = z.object({
  label: z.string().max(120),
  detail: z.string().max(60),
  href: z.string().max(300).regex(/^\//, "A source is a page in the app."),
});
export type DraftSource = z.infer<typeof draftSourceSchema>;

/** E16-03: set when the text started as a Brutus draft, with the sources it was written from. */
const brutus = {
  brutusDraft: z.boolean().optional().default(false),
  sources: z.array(draftSourceSchema).max(8).optional().default([]),
};

/** What the composer sends. Email needs a subject and WhatsApp a title. */
export const sendMessageSchema = z.discriminatedUnion("channel", [
  z.object({ channel: z.literal("sms"), contactId: id, body: body(SMS_MAX, "SMS"), ...brutus }),
  z.object({
    channel: z.literal("email"),
    contactId: id,
    subject: z
      .string({ error: "Add a subject." })
      .trim()
      .min(1, "Add a subject.")
      .max(EMAIL_SUBJECT_MAX, `Keep the subject under ${EMAIL_SUBJECT_MAX} characters.`),
    body: body(EMAIL_BODY_MAX, "email"),
    ...brutus,
  }),
  z.object({
    channel: z.literal("whatsapp"),
    contactId: id,
    title: z
      .string({ error: "Add a title." })
      .trim()
      .min(1, "Add a title.")
      .max(WHATSAPP_TITLE_MAX, `Keep the title under ${WHATSAPP_TITLE_MAX} characters.`),
    body: body(WHATSAPP_MAX, "message"),
    ...brutus,
  }),
]);
export type SendMessageInput = z.output<typeof sendMessageSchema>;

export const messageIdSchema = z.object({
  eventId: z.string({ error: "Pick a message." }).trim().min(1).max(64),
});

export const contactIdSchema = z.object({ contactId: id });

export const contactSearchSchema = z.object({
  q: z.string().trim().max(100).catch("").default(""),
});

export type SendOutcome = {
  eventId: string;
  status: MessageStatus;
  error: string | null;
  /** The provider's id, to match delivery receipts. */
  messageId?: string | null;
};

/** Add a contact from the picker: the account, a name, and a phone or an email to message. */
export const addMessageContactSchema = z
  .object({
    accountId: z.string({ error: "Pick an account." }).trim().min(1, "Pick an account.").max(64),
    firstName: z
      .string({ error: "Enter a first name." })
      .trim()
      .min(1, "Enter a first name.")
      .max(80),
    lastName: z.string({ error: "Enter a last name." }).trim().min(1, "Enter a last name.").max(80),
    phone: z.string().trim().max(40).optional().default(""),
    email: z.string().trim().max(200).optional().default(""),
  })
  .refine((v) => v.phone !== "" || v.email !== "", {
    message: "Add a phone or an email, so there is a way to message them.",
    path: ["phone"],
  });
export type AddMessageContactInput = z.output<typeof addMessageContactSchema>;

export const accountSearchSchema = z.object({
  q: z.string().trim().max(100).catch("").default(""),
});

// ---- Compose and send to many (write the message, pick the audience, pick who) ----

export const AUDIENCES = ["contacts", "leads"] as const;
export type Audience = (typeof AUDIENCES)[number];
export const AUDIENCE_LABEL: Record<Audience, string> = { contacts: "Contacts", leads: "Leads" };
/** The most people one send goes to. */
export const BULK_MAX = 200;

export const audienceQuerySchema = z.object({
  audience: z.enum(AUDIENCES).catch("contacts"),
  channel: z.enum(MESSAGE_CHANNELS).catch("sms"),
  q: z.string().trim().max(100).catch("").default(""),
  tier: z.enum(Tier).nullable().catch(null).default(null),
  leadStatus: z.enum(LeadStatus).nullable().catch(null).default(null),
});
export type AudienceQuery = z.output<typeof audienceQuerySchema>;

/** One person the message can go to; `blocked` says why not when they cannot get it. */
export type AudienceMember = {
  id: string;
  name: string;
  detail: string;
  address: string | null;
  blocked: string | null;
};

const recipients = z
  .array(z.string().trim().min(1).max(64))
  .min(1, "Pick at least one person.")
  .max(BULK_MAX, `Send to ${BULK_MAX} people or fewer at a time.`);

const subject = z
  .string({ error: "Add a subject." })
  .trim()
  .min(1, "Add a subject.")
  .max(EMAIL_SUBJECT_MAX, `Keep the subject under ${EMAIL_SUBJECT_MAX} characters.`);
const title = z
  .string({ error: "Add a title." })
  .trim()
  .min(1, "Add a title.")
  .max(WHATSAPP_TITLE_MAX, `Keep the title under ${WHATSAPP_TITLE_MAX} characters.`);

export const bulkSendSchema = z.discriminatedUnion("channel", [
  z.object({
    channel: z.literal("sms"),
    audience: z.enum(AUDIENCES),
    ids: recipients,
    body: body(SMS_MAX, "SMS"),
  }),
  z.object({
    channel: z.literal("email"),
    audience: z.enum(AUDIENCES),
    ids: recipients,
    subject,
    body: body(EMAIL_BODY_MAX, "email"),
  }),
  z.object({
    channel: z.literal("whatsapp"),
    audience: z.enum(AUDIENCES),
    ids: recipients,
    title,
    body: body(WHATSAPP_MAX, "message"),
  }),
]);
export type BulkSendInput = z.output<typeof bulkSendSchema>;

export type BulkResult = {
  id: string;
  name: string;
  status: MessageStatus | "SKIPPED";
  error: string | null;
};
export type BulkOutcome = { sent: number; failed: number; skipped: number; results: BulkResult[] };
