// leadgen conversations (E13-47) - pure rules: which channel a reply goes out on, whether the
// channel's reply window is open, who may reply, and how a stored status reads to the rep.

import type { IdentityKind, LeadChannel, MessageDirection, Role } from "@prisma/client";

import {
  APPROVED_TEMPLATE,
  REPLY_WINDOW_HOURS,
  THREAD_CHANNEL_LABEL,
  THREAD_CHANNELS,
  type DeliveryState,
  type ReplyWindow,
  type ThreadChannel,
} from "./types";

const HOUR_MS = 60 * 60 * 1000;

export function isThreadChannel(c: LeadChannel | string): c is ThreadChannel {
  return (THREAD_CHANNELS as readonly string[]).includes(c);
}

type Msg = { channel: LeadChannel; direction: MessageDirection; sentAt: Date };

/**
 * The channel a reply goes out on: the one the person last wrote on. With no message from them
 * on a message channel, the channel the lead came in on, when that is a message channel.
 */
export function replyChannel(
  messages: readonly Msg[],
  leadChannel: LeadChannel,
): ThreadChannel | null {
  let last: Msg | null = null;
  for (const m of messages) {
    if (m.direction !== "IN" || !isThreadChannel(m.channel)) continue;
    if (!last || m.sentAt.getTime() >= last.sentAt.getTime()) last = m;
  }
  if (last && isThreadChannel(last.channel)) return last.channel;
  return isThreadChannel(leadChannel) ? leadChannel : null;
}

/**
 * Whether a free-form reply may go out on the channel now: within its window after the person's
 * last message there. Outside it, why not, and the approved template where the channel has one.
 */
export function replyWindow(
  channel: ThreadChannel,
  messages: readonly Msg[],
  now: Date,
  fill: { name: string; organisation: string } = { name: "", organisation: "" },
): ReplyWindow {
  const hours = REPLY_WINDOW_HOURS[channel];
  if (hours === null) return { open: true, closesAt: null };
  const lastIn = messages
    .filter((m) => m.direction === "IN" && m.channel === channel)
    .reduce<Date | null>((at, m) => (!at || m.sentAt > at ? m.sentAt : at), null);
  if (lastIn) {
    const closesAt = new Date(lastIn.getTime() + hours * HOUR_MS);
    if (closesAt.getTime() > now.getTime()) return { open: true, closesAt };
  }
  const label = THREAD_CHANNEL_LABEL[channel];
  const template = approvedTemplate(channel, fill);
  const why = lastIn
    ? `${label} only allows a reply within ${hours} hours of their last message, and that has passed.`
    : `${label} only allows a reply within ${hours} hours of a message from them, and they have not written here.`;
  return {
    open: false,
    reason: template
      ? `${why} You can send the approved template to ask them to write back.`
      : `${why} Wait for them to write again, or reach them another way.`,
    template,
  };
}

/** The channel's approved template with the person's first name and the organisation's name. */
export function approvedTemplate(
  channel: ThreadChannel,
  fill: { name: string; organisation: string },
): string | null {
  const text = APPROVED_TEMPLATE[channel];
  if (!text) return null;
  const first = fill.name.trim().split(/\s+/)[0] ?? "";
  return text
    .replace("Hello {name}, ", first ? `Hello ${first}, ` : "Hello, ")
    .replace("{name}", first)
    .replace("{organisation}", fill.organisation.trim() || "our team");
}

/** Only the lead's owner, managers and admins reply to a lead. */
export function mayReply(
  user: { id: string; role: Role },
  lead: { ownerId: string | null },
): boolean {
  if (user.role === "ADMIN" || user.role === "MANAGER") return true;
  return user.role === "REP" && lead.ownerId === user.id;
}

/** The identity kind that holds the person's address on each channel. */
const IDENTITY_OF: Record<ThreadChannel, IdentityKind> = {
  WHATSAPP: "WHATSAPP",
  FACEBOOK: "MESSENGER",
  INSTAGRAM: "INSTAGRAM",
  SMS: "PHONE",
  EMAIL: "EMAIL",
};

/** The person's address on the channel: their id there, else the lead's phone or email. */
export function replyAddress(
  channel: ThreadChannel,
  lead: {
    email: string | null;
    phone: string | null;
    identities: readonly { kind: IdentityKind; value: string }[];
  },
): string | null {
  const id = lead.identities.find((i) => i.kind === IDENTITY_OF[channel])?.value;
  if (id) return id;
  if (channel === "EMAIL") return lead.email;
  if (channel === "SMS" || channel === "WHATSAPP")
    return lead.phone ?? lead.identities.find((i) => i.kind === "PHONE")?.value ?? null;
  return null;
}

/**
 * A stored outbound status as the rep sees it. A stored message has left us (the provider took
 * it, QUEUED included) or failed; "sending" is only the moment before the send answers.
 */
export function deliveryState(status: string | null): DeliveryState {
  return status === "FAILED" ? "failed" : "sent";
}

/** A person has replied on the thread: the automatic reply and the qualify bot stop for good. */
export function repliedByRep(
  messages: readonly { direction: MessageDirection; sentById: string | null }[],
): boolean {
  return messages.some((m) => m.direction === "OUT" && m.sentById !== null);
}
