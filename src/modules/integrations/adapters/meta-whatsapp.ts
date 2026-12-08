import {
  cloudMessageId,
  cloudTextMessage,
  isOutsideWindow,
  metaFailureMessage,
} from "@/modules/whatsapp/service";

import { IntegrationError } from "../service";
import type { HttpClient, OutboundWhatsApp, SmsStatus, WhatsAppAdapter } from "../types";

export type OwnNumber = { phoneNumberId: string; accessToken: string };

/**
 * WhatsApp from the organisation's own number (Embedded Signup) through the Meta Cloud API.
 * Without one, or when Meta refuses free text because the person has not written in the last
 * 24 hours (only approved templates may go then), the message goes through `fallback`: Ballo's
 * shared number, which fits it to an approved template.
 */
export class OwnNumberWhatsAppAdapter implements WhatsAppAdapter {
  constructor(
    private readonly opts: {
      fallback: WhatsAppAdapter;
      sender: () => Promise<OwnNumber | null>;
      http: HttpClient;
      graphUrl: string;
      timeoutMs?: number;
    },
  ) {}

  async send(msg: OutboundWhatsApp): Promise<{ id: string; status: SmsStatus }> {
    const own = await this.opts.sender().catch(() => null);
    if (!own) return this.opts.fallback.send(msg);
    const res = await this.opts.http({
      method: "POST",
      url: `${this.opts.graphUrl.replace(/\/+$/, "")}/${own.phoneNumberId}/messages`,
      headers: { authorization: `Bearer ${own.accessToken}` },
      body: cloudTextMessage(msg.to, msg.body, msg.title),
      timeoutMs: this.opts.timeoutMs,
    });
    if (res.status >= 200 && res.status < 300) {
      const id = cloudMessageId(res.body);
      if (!id) throw new IntegrationError("HTTP", "Meta did not return a message id.");
      return { id, status: "SENT" };
    }
    if (isOutsideWindow(res.body)) return this.opts.fallback.send(msg);
    throw new IntegrationError("HTTP", metaFailureMessage(res.body), res.status);
  }
}
