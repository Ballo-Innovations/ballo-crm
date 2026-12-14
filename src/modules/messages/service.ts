// messages module - pure rules (E9-10). No database, no I/O: queries and mutations call these.

import { EngagementType } from "@prisma/client";

import {
  CHANNEL_LABEL,
  MESSAGE_CHANNELS,
  SMS_MULTIPART,
  SMS_PART,
  type ChannelAvailability,
  type ConversationRow,
  type MessageChannel,
  type MessageDirection,
  type MessageEventRow,
  type MessagesParams,
  type MessageStatus,
  type ThreadMessage,
} from "./types";

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

/** The channel a message event is on, or null when the event is not a message. */
export function channelOf(type: EngagementType): MessageChannel | null {
  switch (type) {
    case EngagementType.SMS:
      return "sms";
    case EngagementType.EMAIL_IN:
    case EngagementType.EMAIL_OUT:
      return "email";
    case EngagementType.WHATSAPP:
      return "whatsapp";
    default:
      return null;
  }
}

/**
 * Inbound or outbound. Email says so in its type; SMS and WhatsApp in `meta.direction` ("IN" for
 * a reply the webhook stored). An SMS or WhatsApp without a direction was sent by us.
 */
export function directionOf(type: EngagementType, meta: unknown): MessageDirection {
  if (type === EngagementType.EMAIL_IN) return "in";
  if (type === EngagementType.EMAIL_OUT) return "out";
  return asRecord(meta).direction === "IN" ? "in" : "out";
}

/** An outbound message's delivery status from `meta.status`; null when inbound or unknown. */
export function statusOf(direction: MessageDirection, meta: unknown): MessageStatus | null {
  if (direction === "in") return null;
  const raw = asRecord(meta).status;
  return raw === "QUEUED" || raw === "SENT" || raw === "FAILED" ? raw : null;
}

/** True for an inbound message nobody has opened yet (the webhook sets `meta.unread`). */
export function isUnread(row: Pick<MessageEventRow, "type" | "meta">): boolean {
  return directionOf(row.type, row.meta) === "in" && asRecord(row.meta).unread === true;
}

/** The sources kept on a message drafted with Brutus: well-formed rows only. */
export function sourcesOf(raw: unknown): { label: string; detail: string; href: string }[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((row) => {
    const r = asRecord(row);
    const label = text(r.label);
    const href = text(r.href);
    return label && href?.startsWith("/") ? [{ label, detail: text(r.detail) ?? "", href }] : [];
  });
}

/**
 * A stored event as a thread message, or null when it is not a message. The subject is the
 * email subject or WhatsApp title from `meta`; an older email event without one shows its title.
 */
export function toThreadMessage(row: MessageEventRow): ThreadMessage | null {
  const channel = channelOf(row.type);
  if (!channel) return null;
  const meta = asRecord(row.meta);
  const direction = directionOf(row.type, row.meta);
  const subject =
    text(meta.subject) ?? text(meta.title) ?? (channel === "email" ? text(row.title) : null);
  const body = text(row.body) ?? (channel === "email" ? "" : row.title);
  return {
    id: row.id,
    channel,
    direction,
    subject,
    body,
    at: row.occurredAt,
    status: statusOf(direction, row.meta),
    error: direction === "out" ? text(meta.error) : null,
    brutusDraft: direction === "out" && meta.brutusDraft === true,
    sources: sourcesOf(meta.sources),
  };
}

/** One line for the conversation list: "You: " before what we sent, the subject before the body. */
export function previewOf(m: Pick<ThreadMessage, "direction" | "subject" | "body">): string {
  const content = (m.subject ?? m.body).replace(/\s+/g, " ").trim();
  return m.direction === "out" ? `You: ${content}` : content;
}

/** SMS and WhatsApp need a phone number, email an email address. */
export function channelsFor(contact: {
  phone: string | null;
  email: string | null;
}): ChannelAvailability {
  const phone = !!contact.phone?.trim();
  return { sms: phone, whatsapp: phone, email: !!contact.email?.trim() };
}

/** Why channels are off for this contact, or null when it can receive all three. */
export function unavailableReason(channels: ChannelAvailability): string | null {
  if (!channels.sms && !channels.email) {
    return "No phone or email on file: add one on the contact to message them.";
  }
  if (!channels.sms) return "No phone on file: SMS and WhatsApp are off.";
  if (!channels.email) return "No email on file: Email is off.";
  return null;
}

/**
 * The channel the composer starts on: the last one used in the conversation if the contact can
 * still receive it, else WhatsApp, SMS, then email. Null when the contact can receive nothing.
 */
export function defaultChannel(
  channels: ChannelAvailability,
  last: MessageChannel | null,
): MessageChannel | null {
  if (last && channels[last]) return last;
  return (["whatsapp", "sms", "email"] as const).find((c) => channels[c]) ?? null;
}

/** Characters and parts of an SMS (GSM-7: one part up to 160, then parts of 153). */
export function smsParts(length: number): { length: number; parts: number; limit: number } {
  if (length <= SMS_PART) return { length, parts: 1, limit: SMS_PART };
  const parts = Math.ceil(length / SMS_MULTIPART);
  return { length, parts, limit: parts * SMS_MULTIPART };
}

/** "34 / 160" or "170 / 306 · 2 SMS". */
export function smsCounter(length: number): string {
  const { parts, limit } = smsParts(length);
  return parts > 1 ? `${length} / ${limit} · ${parts} SMS` : `${length} / ${limit}`;
}

/** The title an outbound message gets on the account timeline. */
export function outboundTitle(
  channel: MessageChannel,
  contactName: string,
  subject?: string | null,
): string {
  if (channel === "email") return subject ? `Email: ${subject}` : `Email to ${contactName}`;
  return `${CHANNEL_LABEL[channel]} to ${contactName}`;
}

type ContactInfo = { name: string; accountId: string; accountName: string };

/**
 * Message events (newest first) as one conversation per contact, newest conversation first.
 * Events without a contact, or whose contact is not in `contacts`, are left out.
 */
export function buildConversations(
  rows: readonly MessageEventRow[],
  contacts: ReadonlyMap<string, ContactInfo>,
): ConversationRow[] {
  const byContact = new Map<string, ConversationRow>();
  // Contacts whose latest reply from us has been passed: older messages no longer count.
  const answered = new Set<string>();
  const sorted = [...rows].sort((a, b) => b.occurredAt.getTime() - a.occurredAt.getTime());
  for (const row of sorted) {
    if (!row.contactId) continue;
    const contact = contacts.get(row.contactId);
    const message = toThreadMessage(row);
    if (!contact || !message) continue;
    const existing = byContact.get(row.contactId);
    if (!existing) {
      byContact.set(row.contactId, {
        contactId: row.contactId,
        name: contact.name,
        accountId: contact.accountId,
        accountName: contact.accountName,
        lastAt: message.at,
        lastChannel: message.channel,
        lastDirection: message.direction,
        preview: previewOf(message),
        unread: isUnread(row),
        channels: [message.channel],
        waitingSince: message.direction === "in" ? message.at : null,
      });
      if (message.direction === "out") answered.add(row.contactId);
      continue;
    }
    // Newest first: the wait began at the oldest message from them since our last reply.
    if (!answered.has(row.contactId)) {
      if (message.direction === "out") answered.add(row.contactId);
      else existing.waitingSince = message.at;
    }
    if (isUnread(row)) existing.unread = true;
    if (!existing.channels.includes(message.channel)) existing.channels.push(message.channel);
  }
  return [...byContact.values()];
}

/** The conversations the search, channel and unread filters let through (they combine). */
export function filterConversations(
  rows: readonly ConversationRow[],
  params: Pick<MessagesParams, "q" | "channel" | "unread">,
): ConversationRow[] {
  const q = params.q.trim().toLowerCase();
  return rows.filter(
    (r) =>
      (!q || `${r.name} ${r.accountName}`.toLowerCase().includes(q)) &&
      (params.channel === "all" || r.channels.includes(params.channel)) &&
      (!params.unread || r.unread),
  );
}

/** `meta` with the delivery outcome of a (re)send merged in; a success clears an old error. */
export function withDelivery(
  meta: unknown,
  outcome: { status: MessageStatus; messageId?: string | null; error?: string | null },
): Record<string, unknown> {
  const next: Record<string, unknown> = { ...asRecord(meta), status: outcome.status };
  if (outcome.messageId) next.messageId = outcome.messageId;
  if (outcome.error) next.error = outcome.error;
  else delete next.error;
  return next;
}

/** `meta` with the unread flag cleared. */
export function markedRead(meta: unknown): Record<string, unknown> {
  return { ...asRecord(meta), unread: false };
}

export function isMessageChannel(value: unknown): value is MessageChannel {
  return typeof value === "string" && (MESSAGE_CHANNELS as readonly string[]).includes(value);
}

/** What a stored outbound message needs to be sent again (Retry). */
export function resendContent(row: MessageEventRow): {
  channel: MessageChannel;
  subject: string | null;
  body: string;
} | null {
  const message = toThreadMessage(row);
  if (!message || message.direction !== "out") return null;
  return { channel: message.channel, subject: message.subject, body: message.body };
}

/**
 * What a one-to-one message to a lead should do, from where the lead is (Leads drawer, Reach
 * out). Goes to the campaign draft as its goal, so Brutus writes to it and the check holds it to
 * the facts. At most 300 characters.
 */
export function leadDraftGoal(lead: {
  status: string;
  company: string;
  source: string | null;
}): string {
  const who = lead.company.trim() ? ` at ${lead.company.trim().slice(0, 80)}` : "";
  const via = lead.source?.trim()
    ? ` They came to us through ${lead.source.trim().slice(0, 60)}.`
    : "";
  const goal =
    lead.status === "NEW"
      ? `A first, friendly hello to a new enquiry${who}: thank them for getting in touch and ask one question about what they need.${via}`
      : lead.status === "NURTURE"
        ? `A light check-in with someone${who} we spoke to a while ago: ask whether now is a better time to talk.${via}`
        : `A short follow-up to someone${who} we have already contacted: ask whether they had a chance to think about it and offer a quick call.${via}`;
  return goal.slice(0, 300);
}
