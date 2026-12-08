// leadgen source `whatsapp` (E13-10): WhatsApp's customer service window. A free-form reply may
// only be sent within 24 hours of the person's last message; after that only an approved
// template may be sent. Pure: the ConversationAdapter checks it before a WhatsApp reply.

export const WHATSAPP_REPLY_WINDOW_HOURS = 24;

/** Whether a free-form reply may go out now, given when the person last wrote (null: never). */
export function insideReplyWindow(lastInboundAt: Date | null, now: Date): boolean {
  if (!lastInboundAt) return false;
  return now.getTime() - lastInboundAt.getTime() <= WHATSAPP_REPLY_WINDOW_HOURS * 3_600_000;
}
