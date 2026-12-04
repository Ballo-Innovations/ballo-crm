// webhooks module - pure rules (E18-05): the address check, signing, retry backoff and the
// payload envelope. No database and no network here.

import { randomBytes } from "node:crypto";
import { isIP } from "node:net";

import { isPrivateAddress } from "@/modules/integrations/web/service";
import { signWebhookBody } from "@/modules/integrations/service";
import { LOST_STAGE, WON_STAGE } from "@/modules/pipeline/types";

import type { WebhookPayload } from "./types";

export { isPrivateAddress };

/** Minutes to wait before each retry: after the 1st failed attempt, the 2nd, and so on. */
export const RETRY_DELAYS_MIN = [1, 5, 30, 120, 720] as const;
/** The first try plus one per delay above; after this many the delivery has failed. */
export const MAX_ATTEMPTS = RETRY_DELAYS_MIN.length + 1;
/** A receiver that has not answered after this long has failed this attempt. */
export const DELIVERY_TIMEOUT_MS = 10_000;
/** The header with `sha256=<hex HMAC of the raw body>`. */
export const SIGNATURE_HEADER = "X-BalloCRM-Signature";

/**
 * When to try again after `attempts` tries have failed, or null when there are no tries left.
 * 1 failed attempt waits 1 minute, then 5, 30, 120 and 720.
 */
export function nextAttemptAt(attempts: number, now: Date): Date | null {
  if (attempts >= MAX_ATTEMPTS) return null;
  const delay = RETRY_DELAYS_MIN[Math.max(0, attempts - 1)]!;
  return new Date(now.getTime() + delay * 60_000);
}

export type UrlRefusal = "INVALID_URL" | "NOT_HTTPS" | "CREDENTIALS" | "PRIVATE_ADDRESS";

export const URL_REFUSAL_MESSAGE: Record<UrlRefusal, string> = {
  INVALID_URL: "Enter a full address, like https://hooks.example.com/crm.",
  NOT_HTTPS: "Use an https:// address, so events are encrypted on the way.",
  CREDENTIALS:
    "Leave the user name and password out of the address; the signature proves it is us.",
  PRIVATE_ADDRESS: "That address is on a private or local network. Use a public https:// address.",
};

/** The checks that need no network: https, no credentials, not localhost or a private IP. */
export function checkEndpointUrl(
  raw: string,
): { ok: true; url: URL } | { ok: false; reason: UrlRefusal } {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, reason: "INVALID_URL" };
  }
  if (url.protocol !== "https:") return { ok: false, reason: "NOT_HTTPS" };
  if (url.username || url.password) return { ok: false, reason: "CREDENTIALS" };
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost")) {
    return { ok: false, reason: "PRIVATE_ADDRESS" };
  }
  if (isIP(host) && isPrivateAddress(host)) return { ok: false, reason: "PRIVATE_ADDRESS" };
  return { ok: true, url };
}

/** True when any address a host resolves to is private or local (one is enough to refuse). */
export function anyPrivate(addresses: string[]): boolean {
  return addresses.some((a) => isPrivateAddress(a));
}

/** A new signing secret: shown to the admin once, then kept only encrypted. */
export function generateWebhookSecret(): string {
  return `whsec_${randomBytes(24).toString("base64url")}`;
}

/** The header value for a raw body: `sha256=<hex>`, as our own inbound webhooks expect. */
export function signatureHeader(rawBody: string, secret: string): string {
  return `sha256=${signWebhookBody(rawBody, secret)}`;
}

/** The JSON a receiver gets. BigInt values become strings; dates ISO strings. */
export function buildPayload(
  eventId: string,
  type: string,
  time: Date,
  data: Record<string, unknown>,
): WebhookPayload {
  return JSON.parse(
    JSON.stringify({ id: eventId, type, time: time.toISOString(), data }, (_k, v: unknown) =>
      typeof v === "bigint" ? v.toString() : v,
    ),
  ) as WebhookPayload;
}

/** The events a stage move sends: always stage_changed, and won or lost when it closed. */
export function stageEvents(toStage: string): ("deal.stage_changed" | "deal.won" | "deal.lost")[] {
  if (toStage === WON_STAGE) return ["deal.stage_changed", "deal.won"];
  if (toStage === LOST_STAGE) return ["deal.stage_changed", "deal.lost"];
  return ["deal.stage_changed"];
}

/** Whether a 3-digit status counts as delivered. A redirect is not followed and fails. */
export function delivered(status: number): boolean {
  return status >= 200 && status < 300;
}

/** A short reason for the log, never the receiver's whole answer. */
export function clipError(message: string): string {
  return message.length > 200 ? `${message.slice(0, 199)}…` : message;
}
