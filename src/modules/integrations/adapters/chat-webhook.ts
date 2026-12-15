import { lookup } from "node:dns/promises";

import { anyPrivate, checkEndpointUrl } from "@/modules/webhooks/service";

import { IntegrationError, assertOk } from "../service";
import type { ChatAdapter, ChatMessage, HttpClient } from "../types";

/** Why an address may not be called, or null. Injected in tests, which have no DNS. */
export type AddressCheck = (url: URL) => Promise<string | null>;

/** Refuses a host that is, or resolves to, a private or local address. */
export async function checkPublicAddress(url: URL): Promise<string | null> {
  if (!checkEndpointUrl(url.toString()).ok) return "The address is not a public https:// address.";
  try {
    const host = url.hostname.replace(/^\[|\]$/g, "");
    const found = (await lookup(host, { all: true })).map((a) => a.address);
    return anyPrivate(found) ? "The address resolves to a private network." : null;
  } catch {
    return "The address could not be found.";
  }
}

/** The body an incoming webhook takes: one text with the link under it. */
export function webhookBody(msg: Pick<ChatMessage, "text" | "url">): { text: string } {
  return { text: `${msg.text}\n${msg.url}` };
}

export type WebhookChatOptions = {
  http: HttpClient;
  timeoutMs?: number;
  checkAddress?: AddressCheck;
};

/**
 * Team chat in live mode (E18-06): posts `{ text }` to the organisation's own incoming webhook,
 * the shape chat tools' incoming webhooks share. The address is checked each time it is called,
 * since what a host name resolves to can change after it was saved.
 */
export class WebhookChatAdapter implements ChatAdapter {
  constructor(private readonly opts: WebhookChatOptions) {}

  async send(msg: ChatMessage): Promise<{ messageId: string }> {
    if (!msg.webhookUrl) {
      throw new IntegrationError("CONFIG", "No chat webhook address is saved.");
    }
    let url: URL;
    try {
      url = new URL(msg.webhookUrl);
    } catch {
      throw new IntegrationError("CONFIG", "The chat webhook address is not a valid address.");
    }
    const refused = await (this.opts.checkAddress ?? checkPublicAddress)(url);
    if (refused) throw new IntegrationError("CONFIG", refused);
    const res = await this.opts.http({
      method: "POST",
      url: url.toString(),
      body: webhookBody(msg),
      timeoutMs: this.opts.timeoutMs,
    });
    assertOk(res);
    // An incoming webhook answers "ok" with no id; the time stands in for one in the log.
    return { messageId: `sent-${Date.now()}` };
  }
}
