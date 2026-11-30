// integrations module - Adapter interfaces, registry, mocks.
// Owner: Dev C | Epic: E9 (docs/04-delivery/03-tickets.csv)
//
// Pure business logic - no DB access, no I/O. Unit tests live next to this file
// (`service.test.ts`).

import { createHmac, timingSafeEqual } from "node:crypto";

import { z } from "zod";

import { normalizePhone } from "@/modules/accounts/phone";

import type {
  AdapterFailure,
  AppEnvName,
  EspfAccountStatus,
  IntegrationErrorCode,
  SmsStatus,
} from "./types";

/** Thrown inside adapters; the registry turns it into a typed `AdapterFailure`. */
export class IntegrationError extends Error {
  constructor(
    public readonly code: IntegrationErrorCode,
    message: string,
    public readonly httpStatus?: number,
  ) {
    super(message);
    this.name = "IntegrationError";
  }
}

/** Any thrown value as a typed failure. Never throws itself. */
export function toFailure(err: unknown): AdapterFailure {
  if (err instanceof IntegrationError) {
    return err.httpStatus === undefined
      ? { code: err.code, message: err.message }
      : { code: err.code, message: err.message, httpStatus: err.httpStatus };
  }
  if (err instanceof Error) return { code: "UNKNOWN", message: err.message || err.name };
  return { code: "UNKNOWN", message: String(err) };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The first non-empty string among `keys`, looked up on the body and then on `body.data`
 * (providers often wrap the payload). Undefined when none is present.
 */
export function pickString(body: unknown, keys: readonly string[]): string | undefined {
  const layers = isRecord(body) ? [body, body.data] : [];
  for (const layer of layers) {
    if (!isRecord(layer)) continue;
    for (const key of keys) {
      const value = layer[key];
      if (typeof value === "string" && value.trim() !== "") return value;
      if (typeof value === "number") return String(value);
    }
  }
  return undefined;
}

/** Like `pickString`, but a missing value is an INVALID_RESPONSE error. */
export function requireString(body: unknown, keys: readonly string[], what: string): string {
  const value = pickString(body, keys);
  if (value === undefined) {
    throw new IntegrationError("INVALID_RESPONSE", `Response has no ${what}.`);
  }
  return value;
}

const SMS_STATUS: Record<string, SmsStatus> = {
  QUEUED: "QUEUED",
  ACCEPTED: "QUEUED",
  PENDING: "QUEUED",
  SCHEDULED: "QUEUED",
  SENT: "SENT",
  DELIVERED: "SENT",
  SUCCESS: "SENT",
  FAILED: "FAILED",
  REJECTED: "FAILED",
  UNDELIVERED: "FAILED",
  ERROR: "FAILED",
};

/** A provider's SMS status word as ours. Unknown or missing means the message is queued. */
export function mapSmsStatus(raw: string | undefined): SmsStatus {
  return (raw && SMS_STATUS[raw.trim().toUpperCase()]) || "QUEUED";
}

export function mapEspfStatus(raw: string | undefined): EspfAccountStatus {
  const value = raw?.trim().toUpperCase();
  return value === "ACTIVE" || value === "SUSPENDED" ? value : "UNKNOWN";
}

/** The error message a provider put in its body (`error`, problem JSON `detail`, `message`). */
export function errorMessageFromBody(body: unknown, status: number): string {
  return pickString(body, ["detail", "error", "message", "title"]) ?? `HTTP ${status}`;
}

/** A non-2xx response as an HTTP error; a 2xx response passes through. */
export function assertOk(res: { status: number; body: unknown }): void {
  if (res.status >= 200 && res.status < 300) return;
  throw new IntegrationError("HTTP", errorMessageFromBody(res.body, res.status), res.status);
}

// ---------------------------------------------------------------------------------------------
// SMS and email wire format. Shared by the mock and BalloAds adapters so the two modes send and
// read exactly the same shapes (spec, "Mock parity").
// ---------------------------------------------------------------------------------------------

export type SmsRequestBody = { message: string; recipients: string[] };

export type EmailRequestBody = {
  recipients: string[];
  subject: string;
  templateId?: string;
  htmlBody?: string;
  message?: string;
  variables?: Record<string, string>;
};

export function buildSmsRequest(to: string, body: string): SmsRequestBody {
  if (to.trim() === "")
    throw new IntegrationError("INVALID_REQUEST", "At least one recipient is required.");
  if (body.trim() === "") throw new IntegrationError("INVALID_REQUEST", "Message is required.");
  return { message: body, recipients: [to.trim()] };
}

/** BalloAds takes exactly one of `templateId`, `htmlBody` or `message`; template wins, then HTML. */
export function buildEmailRequest(msg: {
  to: string;
  subject: string;
  text?: string;
  html?: string;
  templateId?: string;
  variables?: Record<string, string>;
}): EmailRequestBody {
  if (msg.to.trim() === "") {
    throw new IntegrationError("INVALID_REQUEST", "At least one recipient is required.");
  }
  const base: EmailRequestBody = { recipients: [msg.to.trim()], subject: msg.subject };
  if (msg.variables && Object.keys(msg.variables).length > 0) base.variables = msg.variables;
  if (msg.templateId) return { ...base, templateId: msg.templateId };
  if (msg.html) return { ...base, htmlBody: msg.html };
  if (msg.text) return { ...base, message: msg.text };
  throw new IntegrationError("INVALID_REQUEST", "Email needs a templateId, html or text body.");
}

export function parseSmsResponse(body: unknown): { id: string; status: SmsStatus } {
  return {
    id: requireString(body, ["id", "messageId", "batchId"], "message id"),
    status: mapSmsStatus(pickString(body, ["status"])),
  };
}

export function parseEmailResponse(body: unknown): { messageId: string } {
  return { messageId: requireString(body, ["messageId", "id"], "message id") };
}

/** Joins a base URL and a path without doubling or dropping the slash. */
export function joinUrl(base: string, path: string): string {
  return `${base.replace(/\/+$/, "")}/${path.replace(/^\/+/, "")}`;
}

// ---------------------------------------------------------------------------------------------
// BalloAds (E9-08)
// ---------------------------------------------------------------------------------------------

export const BALLOADS_PATHS = {
  sms: "/v1/messaging/sms/send",
  email: "/v1/messaging/email/send",
} as const;

export const BALLOADS_TEST_KEY_PREFIX = "ba_test_";

/**
 * The URL and key to call BalloAds with, or a CONFIG error. Outside prod only a test key
 * (`ba_test_...`, sends with a " [TRIAL]" suffix) is accepted: a live or unrecognised key is
 * refused before any request, so dev, stage and local can never send for real.
 */
export function checkBalloAdsSettings(settings: {
  appEnv: AppEnvName;
  apiUrl?: string;
  apiKey?: string;
}): { apiUrl: string; apiKey: string } {
  const apiUrl = settings.apiUrl?.trim();
  const apiKey = settings.apiKey?.trim();
  if (!apiUrl) throw new IntegrationError("CONFIG", "BALLOADS_API_URL is not set.");
  if (!apiKey) throw new IntegrationError("CONFIG", "BALLOADS_API_KEY is not set.");
  if (settings.appEnv !== "prod" && !apiKey.startsWith(BALLOADS_TEST_KEY_PREFIX)) {
    throw new IntegrationError(
      "CONFIG",
      `Only a BalloAds test key (${BALLOADS_TEST_KEY_PREFIX}...) may be used outside prod (APP_ENV=${settings.appEnv}).`,
    );
  }
  return { apiUrl, apiKey };
}

/** Header that carries the webhook signature (assumed, see the integrations spec). */
export const BALLOADS_SIGNATURE_HEADER = "x-balloads-signature";

/** Hex HMAC-SHA256 of the raw request body with the webhook secret. */
export function signWebhookBody(rawBody: string, secret: string): string {
  return createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
}

/**
 * True only when a secret is configured and the header holds the body's HMAC-SHA256, as hex,
 * optionally prefixed `sha256=`. Constant-time comparison.
 */
export function verifyWebhookSignature(
  rawBody: string,
  header: string | null | undefined,
  secret: string | null | undefined,
): boolean {
  if (!secret || !header) return false;
  const given = header
    .trim()
    .replace(/^sha256=/i, "")
    .toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(given)) return false;
  const expected = Buffer.from(signWebhookBody(rawBody, secret), "hex");
  return timingSafeEqual(expected, Buffer.from(given, "hex"));
}

const occurredAtSchema = z.iso.datetime({ offset: true }).optional();

/**
 * Assumed BalloAds webhook body (integrations spec, "Open questions"), the same format the
 * mock-integrations service posts:
 * - delivery receipt: `{ event: "sms.status" | "email.status", id, status, recipients?, error?, occurredAt? }`
 *   where `id` is the message id the send call returned;
 * - reply: `{ event: "sms.reply" | "email.reply", id?, from, message, subject?, inReplyTo?, occurredAt? }`
 *   where `id` is the provider's id of the inbound message (used to ignore redeliveries).
 */
export const balloAdsWebhookSchema = z.discriminatedUnion("event", [
  z.object({
    event: z.enum(["sms.status", "email.status"]),
    id: z.string().min(1),
    status: z.string().min(1),
    recipients: z.array(z.string()).optional(),
    error: z.string().optional(),
    occurredAt: occurredAtSchema,
  }),
  z.object({
    event: z.enum(["sms.reply", "email.reply"]),
    id: z.string().min(1).optional(),
    from: z.string().min(1),
    message: z.string(),
    subject: z.string().optional(),
    inReplyTo: z.string().optional(),
    occurredAt: occurredAtSchema,
  }),
]);

type Channel = "sms" | "email";

/** A webhook event in our own terms, independent of the wire format. */
export type BalloAdsDelivery = {
  type: "delivery";
  channel: Channel;
  messageId: string;
  status: string;
  error?: string;
  at?: string;
};
export type BalloAdsReply = {
  type: "reply";
  channel: Channel;
  eventId?: string;
  from: string;
  body: string;
  subject?: string;
  inReplyTo?: string;
  at?: string;
};
export type BalloAdsWebhookEvent = BalloAdsDelivery | BalloAdsReply;

/** The raw body as a webhook event, or null when it is not JSON or not a known event. */
export function parseBalloAdsWebhook(rawBody: string): BalloAdsWebhookEvent | null {
  let json: unknown;
  try {
    json = JSON.parse(rawBody);
  } catch {
    return null;
  }
  const parsed = balloAdsWebhookSchema.safeParse(json);
  if (!parsed.success) return null;
  const w = parsed.data;
  const channel: Channel = w.event.startsWith("email.") ? "email" : "sms";
  if ("status" in w) {
    return {
      type: "delivery",
      channel,
      messageId: w.id,
      status: w.status,
      error: w.error,
      at: w.occurredAt,
    };
  }
  return {
    type: "reply",
    channel,
    eventId: w.id,
    from: w.from,
    body: w.message,
    subject: w.subject,
    inReplyTo: w.inReplyTo,
    at: w.occurredAt,
  };
}

/** How to find the contact a reply came from: by E.164 phone for SMS, by email otherwise. */
export function replySenderMatch(
  reply: Pick<BalloAdsReply, "channel" | "from">,
): { phones: string[] } | { email: string } {
  if (reply.channel === "email") return { email: reply.from.trim().toLowerCase() };
  const raw = reply.from.trim();
  const e164 = normalizePhone(raw);
  return { phones: [...new Set(e164 ? [e164, raw] : [raw])] };
}

/** Title for the EngagementEvent a reply becomes. */
export function replyTitle(reply: Pick<BalloAdsReply, "channel" | "subject">): string {
  if (reply.channel === "sms") return "SMS reply";
  const subject = reply.subject?.trim();
  return subject ? `Email reply: ${subject}` : "Email reply";
}
