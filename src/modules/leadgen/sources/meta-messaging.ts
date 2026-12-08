// leadgen module - Messenger platform messaging events (Facebook Page messages, E13-11, and
// Instagram messages, the same format) to intake items. Pure: the two sources' parses call it
// with their channel. Echoes of our own replies, delivery and read receipts, reactions and edits
// carry no new message from the person and give no item.

import type { IdentityKind, LeadChannel } from "@prisma/client";

import { idsInText } from "@/modules/leadgen/service";
import type { IntakeItem } from "@/modules/pipeline/intake/types";

import { asList, asRecord, asText, metaEntries, metaTime } from "./meta-payload";

/** A lead from a message with no email or phone yet waits for review: under any threshold. */
export const ID_ONLY_CONFIDENCE = 20;

/** How an attachment with no text is noted on the lead (its content is not downloaded). */
const ATTACHMENT_LABEL: Readonly<Record<string, string>> = {
  image: "Photo",
  video: "Video",
  audio: "Audio",
  file: "File",
  sticker: "Sticker",
  location: "Location",
  share: "Shared post",
  story_mention: "Story mention",
  ig_reel: "Reel",
  reel: "Reel",
};

/** The person's words, with any attachment, story reply or button tap noted. */
export function messagingText(event: Record<string, unknown>): string | null {
  const message = asRecord(event.message);
  if (message) {
    const text = asText(message.text);
    const notes = asList(message.attachments).map((a) => {
      const type = asText(asRecord(a)?.type) ?? "file";
      return `[${ATTACHMENT_LABEL[type] ?? "Attachment"}]`;
    });
    const story = asRecord(asRecord(message.reply_to)?.story);
    const prefix = story ? "[Story reply] " : "";
    const body = [text, ...(text ? [] : notes)].filter(Boolean).join(" ");
    return body ? `${prefix}${body}` : null;
  }
  const postback = asRecord(event.postback);
  return asText(postback?.title) ?? asText(postback?.payload);
}

export type MessagingSource = {
  key: string;
  channel: Extract<LeadChannel, "FACEBOOK" | "INSTAGRAM">;
  identity: Extract<IdentityKind, "MESSENGER" | "INSTAGRAM">;
  object: "page" | "instagram";
};

/** One messaging event to an intake item; null for an echo, receipt, reaction or edit. */
export function messagingItem(
  event: Record<string, unknown>,
  accountId: string,
  src: MessagingSource,
): IntakeItem | null {
  const message = asRecord(event.message);
  if (message?.is_echo === true || message?.is_deleted === true) return null;
  const sender = asText(asRecord(event.sender)?.id);
  // Our own account writing (an echo without the flag) is not a person.
  if (!sender || sender === accountId) return null;
  const id = asText(message?.mid) ?? asText(asRecord(event.postback)?.mid) ?? null;
  const body = messagingText(event);
  if (!id || !body) return null;
  const written = idsInText(body);
  const email = written.find((i) => i.kind === "EMAIL")?.value ?? null;
  const phone = written.find((i) => i.kind === "PHONE")?.value ?? null;
  return {
    channel: src.channel,
    sourceKey: src.key,
    channelRef: id,
    contactName: null,
    email,
    phone,
    message: body,
    messages: [{ direction: "IN", body, externalId: id, sentAt: metaTime(event.timestamp) }],
    identities: [{ kind: src.identity, value: sender }],
    // Only a channel id to reach them by: a person reviews it first (E13-11).
    confidence: email || phone ? null : ID_ONLY_CONFIDENCE,
    raw: { sender, mid: id, timestamp: asText(event.timestamp) },
  };
}

/**
 * A Messenger platform delivery's items: `entry[].messaging[]` events, and for Instagram also
 * `entry[].changes[]` with field `messages` (the same event in `value`).
 */
export function parseMessaging(payload: unknown, src: MessagingSource): IntakeItem[] {
  const items: IntakeItem[] = [];
  for (const entry of metaEntries(payload, [src.object])) {
    const accountId = asText(entry.id) ?? "";
    const events = [
      ...asList(entry.messaging),
      ...asList(entry.changes)
        .map(asRecord)
        .filter((c) => c?.field === "messages" || c?.field === "messaging")
        .map((c) => c?.value),
    ];
    for (const raw of events) {
      const event = asRecord(raw);
      const item = event ? messagingItem(event, accountId, src) : null;
      if (item) items.push(item);
    }
  }
  return items;
}
