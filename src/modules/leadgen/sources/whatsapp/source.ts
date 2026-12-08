// leadgen source `whatsapp` (E13-10): WhatsApp Cloud API webhook deliveries to intake items.
// Pure: the receiver (E13-05) verifies the call, routes it to the organisation that connected
// the WhatsApp Business account and hands this parse only that account's part. Each inbound
// message is one item, referenced by its message id, so a retry is a duplicate; ingestLead
// decides whether it is a new lead, joins an open one or is logged on a known contact's account.
// Status callbacks (sent, delivered, read, failed) carry no message and give no item.

import type { IntakeItem } from "@/modules/pipeline/intake/types";

import { asList, asRecord, asText, emailInText, metaEntries, metaTime } from "../meta-payload";
import type { SyncSourceParser } from "../types";

const KEY = "whatsapp";

/** How each media type is noted on the lead (its content is not downloaded). */
const MEDIA_LABEL: Readonly<Record<string, string>> = {
  image: "Photo",
  video: "Video",
  audio: "Audio",
  document: "Document",
  sticker: "Sticker",
  location: "Location",
  contacts: "Contact card",
};

/** Message types that are not something the person wrote: no item. */
const NOT_A_MESSAGE = new Set(["reaction", "system", "unsupported", "ephemeral"]);

/** The text of one message: its body, or a note of its media type with any caption. */
export function messageText(m: Record<string, unknown>): string | null {
  const type = asText(m.type) ?? "unknown";
  if (NOT_A_MESSAGE.has(type)) return null;
  if (type === "text") return asText(asRecord(m.text)?.body);
  if (type === "button") return asText(asRecord(m.button)?.text);
  if (type === "interactive") {
    const i = asRecord(m.interactive);
    return asText(asRecord(i?.button_reply)?.title) ?? asText(asRecord(i?.list_reply)?.title);
  }
  const media = asRecord(m[type]);
  if (type === "audio" && media?.voice === true) return "[Voice note]";
  const label = MEDIA_LABEL[type] ?? type.charAt(0).toUpperCase() + type.slice(1);
  const detail =
    asText(media?.caption) ??
    asText(media?.filename) ??
    (type === "location" ? (asText(media?.name) ?? asText(media?.address)) : null);
  return detail ? `[${label}] ${detail}` : `[${label}]`;
}

/** One inbound message to an intake item; null for a reaction or a message with no sender. */
function messageItem(m: Record<string, unknown>, names: Map<string, string>): IntakeItem | null {
  const from = asText(m.from);
  const id = asText(m.id);
  const body = messageText(m);
  if (!from || !id || !body) return null;
  const phone = `+${from.replace(/^\+/, "")}`;
  return {
    channel: "WHATSAPP",
    sourceKey: KEY,
    channelRef: id,
    contactName: names.get(from) ?? null,
    phone,
    email: emailInText(body),
    message: body,
    messages: [{ direction: "IN", body, externalId: id, sentAt: metaTime(m.timestamp) }],
    identities: [{ kind: "WHATSAPP", value: phone }],
    raw: { from, id, type: asText(m.type), timestamp: asText(m.timestamp) },
  };
}

export const parse: SyncSourceParser = (payload) => {
  const items: IntakeItem[] = [];
  for (const entry of metaEntries(payload, ["whatsapp_business_account"])) {
    for (const c of asList(entry.changes)) {
      const change = asRecord(c);
      if (change?.field !== "messages") continue;
      const value = asRecord(change.value);
      const names = new Map<string, string>();
      for (const raw of asList(value?.contacts)) {
        const contact = asRecord(raw);
        const waId = asText(contact?.wa_id);
        const name = asText(asRecord(contact?.profile)?.name);
        if (waId && name) names.set(waId, name);
      }
      for (const raw of asList(value?.messages)) {
        const m = asRecord(raw);
        const item = m ? messageItem(m, names) : null;
        if (item) items.push(item);
      }
    }
  }
  return items;
};
