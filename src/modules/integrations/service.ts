// integrations module - Adapter interfaces, registry, mocks.
// Owner: Dev C | Epic: E9 (docs/04-delivery/03-tickets.csv)
//
// Pure business logic - no DB access, no I/O. Unit tests live next to this file
// (`service.test.ts`).

import { createHmac, timingSafeEqual } from "node:crypto";

import type { SectorKey } from "@/modules/sectors/types";

import { z } from "zod";

import { normalizePhone } from "@/modules/accounts/phone";

import {
  CALL_OUTCOMES,
  type AdapterFailure,
  type AppEnvName,
  type CallOutcome,
  type CallState,
  type ErpOrder,
  type ErpOrderLine,
  type EspfAccountPayload,
  type EspfAccountStatus,
  type IntegrationErrorCode,
  type SmsStatus,
} from "./types";

import { brandedEmailHtml } from "./email-layout";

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

// ---------------------------------------------------------------------------------------------
// Calls (E14-11): what a telephony provider's words mean. Tables, not scattered ifs.
// ---------------------------------------------------------------------------------------------

const word = (raw: string) =>
  raw
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");

/** Provider words for how a call ended, across the providers we may sit behind. */
const OUTCOME_WORDS: Record<CallOutcome, readonly string[]> = {
  ANSWERED: ["answered", "completed", "complete", "normal_clearing", "success", "connected"],
  NO_ANSWER: [
    "no_answer",
    "noanswer",
    "not_answered",
    "unanswered",
    "timeout",
    "originator_cancel",
    "canceled",
    "cancelled",
    "missed",
    "failed",
    "unreachable",
  ],
  BUSY: ["busy", "user_busy", "call_rejected", "rejected", "declined"],
  VOICEMAIL: ["voicemail", "machine", "answering_machine", "machine_start", "amd"],
};

/**
 * How a call ended, from the provider's outcome or hang-up word. A word we do not know is read
 * from the call's length: any talk time means it was answered.
 */
export function mapCallOutcome(raw: string | undefined, durationSeconds?: number): CallOutcome {
  const w = raw ? word(raw) : "";
  for (const outcome of CALL_OUTCOMES) {
    if (OUTCOME_WORDS[outcome].includes(w)) return outcome;
  }
  return (durationSeconds ?? 0) > 0 ? "ANSWERED" : "NO_ANSWER";
}

const LIVE_WORDS = ["queued", "initiated", "ringing", "in_progress", "active", "dialing"];

/** Whether the provider's status word says the call is still going. */
export function callInProgress(status: string | undefined): boolean {
  return status ? LIVE_WORDS.includes(word(status)) : false;
}

/**
 * One call as a provider answered it. Only what the body holds is returned: a body with a call
 * id and nothing else is a call we know nothing more about.
 */
export function parseCallState(body: unknown, fallbackId?: string): CallState {
  const callId = pickString(body, ["callId", "id", "sessionId"]) ?? fallbackId;
  if (!callId) throw new IntegrationError("INVALID_RESPONSE", "The provider sent no call id.");
  const out: CallState = { callId };
  const length = pickString(body, ["durationSeconds", "duration"]);
  const seconds = Number(length);
  if (length !== undefined && Number.isFinite(seconds) && seconds >= 0) {
    out.durationSeconds = Math.round(seconds);
  }
  const status = pickString(body, ["status", "state"]);
  const outcome = pickString(body, ["outcome", "hangupCause", "result"]);
  if (callInProgress(status)) {
    out.ended = false;
  } else if (status || outcome) {
    out.ended = true;
    // A status of "completed" alone says the call ended, not how; the outcome word says how.
    out.outcome = mapCallOutcome(outcome ?? status, out.durationSeconds);
  }
  const startedAt = pickString(body, ["startedAt", "startTime"]);
  if (startedAt) out.startedAt = startedAt;
  const left = isRecord(body) ? body.voicemailLeft : undefined;
  if (left === true || left === "true") out.voicemailLeft = true;
  return out;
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
// SMS, email and WhatsApp wire format. Shared by the mock and BalloAds adapters so the two modes
// send and read exactly the same shapes (spec, "Mock parity").
// ---------------------------------------------------------------------------------------------

/** `shortenLinks` asks BalloAds to swap each link for a tracked short link (BalloAds ADR-0132). */
export type SmsRequestBody = { message: string; recipients: string[]; shortenLinks?: true };

export type EmailRequestBody = {
  recipients: string[];
  subject: string;
  /** BalloAds template ids are numbers; a numeric id is sent as one. */
  templateId?: string | number;
  htmlBody?: string;
  message?: string;
  variables?: Record<string, string>;
  saveAsTemplate?: boolean;
  templateName?: string;
};

/**
 * A recipient the SMS network can route: local Zambian forms ("0974 549 983") become
 * 260974549983. BalloAds' direct send passes numbers on as given, and the network drops a
 * number without its country code even though BalloAds reports it accepted.
 */
export function smsRecipient(to: string): string {
  const e164 = normalizePhone(to);
  return e164 ? e164.slice(1) : to.trim();
}

export function buildSmsRequest(to: string, body: string): SmsRequestBody {
  if (to.trim() === "")
    throw new IntegrationError("INVALID_REQUEST", "At least one recipient is required.");
  if (body.trim() === "") throw new IntegrationError("INVALID_REQUEST", "Message is required.");
  const request: SmsRequestBody = { message: body, recipients: [smsRecipient(to)] };
  return /https?:\/\//i.test(body) ? { ...request, shortenLinks: true } : request;
}

/** BalloAds takes exactly one of `templateId`, `htmlBody` or `message`; template wins, then HTML. */
export function buildEmailRequest(msg: {
  to: string;
  subject: string;
  text?: string;
  html?: string;
  templateId?: string;
  variables?: Record<string, string>;
  saveAsTemplateName?: string;
}): EmailRequestBody {
  if (msg.to.trim() === "") {
    throw new IntegrationError("INVALID_REQUEST", "At least one recipient is required.");
  }
  const base: EmailRequestBody = { recipients: [msg.to.trim()], subject: msg.subject };
  if (msg.variables && Object.keys(msg.variables).length > 0) base.variables = msg.variables;
  if (msg.templateId) {
    const id = msg.templateId.trim();
    return { ...base, templateId: /^\d+$/.test(id) ? Number(id) : id };
  }
  if (msg.html) {
    const save = msg.saveAsTemplateName?.trim();
    return save
      ? { ...base, htmlBody: msg.html, saveAsTemplate: true, templateName: save }
      : { ...base, htmlBody: msg.html };
  }
  if (msg.text) return { ...base, htmlBody: brandedEmailHtml(msg.subject, msg.text) };
  throw new IntegrationError("INVALID_REQUEST", "Email needs a templateId, html or text body.");
}

/** BalloAds `subject` is the WhatsApp header; the message is plain text it fits to a template. */
export type WhatsAppRequestBody = {
  message: string;
  subject: string;
  recipients: string[];
  /** The CRM workspace whose own number sends it (BalloAds), when it has one. */
  workspaceId?: string;
};

export function buildWhatsAppRequest(msg: {
  to: string;
  title: string;
  body: string;
  workspaceId?: string;
}): WhatsAppRequestBody {
  if (msg.to.trim() === "") {
    throw new IntegrationError("INVALID_REQUEST", "At least one recipient is required.");
  }
  if (msg.title.trim() === "") throw new IntegrationError("INVALID_REQUEST", "Title is required.");
  if (msg.body.trim() === "") throw new IntegrationError("INVALID_REQUEST", "Message is required.");
  return {
    message: msg.body,
    subject: msg.title.trim(),
    recipients: [smsRecipient(msg.to)],
    ...(msg.workspaceId ? { workspaceId: msg.workspaceId } : {}),
  };
}

/**
 * The id keys a send response may use. BalloAds' direct send answers
 * `{ requestId, channel, results: [{ recipient, success, error }] }`; older or mock answers use
 * `id`, `messageId` or `batchId`.
 */
const MESSAGE_ID_KEYS = ["messageId", "id", "requestId", "batchId"] as const;

/**
 * The provider's reason when it refused the (only) recipient: BalloAds answers 200 with
 * `results[i].success: false` for a bad number or address. Undefined when nothing was refused.
 */
export function recipientRejection(body: unknown): string | undefined {
  const layers = isRecord(body) ? [body, body.data] : [];
  for (const layer of layers) {
    if (!isRecord(layer) || !Array.isArray(layer.results)) continue;
    const refused = layer.results.find((r) => isRecord(r) && r.success === false);
    if (refused === undefined) return undefined;
    const error = isRecord(refused) ? refused.error : undefined;
    return typeof error === "string" && error.trim() !== "" ? error : "The recipient was refused.";
  }
  return undefined;
}

/**
 * True when the body lists recipient results and every one succeeded. BalloAds answers a direct
 * send synchronously with `results[].success`; true means it handed the message to the channel,
 * the same thing its `message.delivered` webhook reports a moment later, so we show it as Sent
 * straight away (the webhook can arrive before the message is stored).
 */
export function allRecipientsAccepted(body: unknown): boolean {
  const layers = isRecord(body) ? [body, body.data] : [];
  for (const layer of layers) {
    if (!isRecord(layer) || !Array.isArray(layer.results) || layer.results.length === 0) continue;
    return layer.results.every((r) => isRecord(r) && r.success === true);
  }
  return false;
}

function sendStatus(body: unknown): SmsStatus {
  if (recipientRejection(body)) return "FAILED";
  if (allRecipientsAccepted(body)) return "SENT";
  return mapSmsStatus(pickString(body, ["status"]));
}

export function parseSmsResponse(body: unknown): { id: string; status: SmsStatus } {
  return {
    id: requireString(body, ["id", "messageId", "batchId", "requestId"], "message id"),
    status: sendStatus(body),
  };
}

/** Same shape as an SMS: an id and QUEUED, SENT or FAILED. */
/**
 * A send from the workspace's own number (through BalloAds) names WhatsApp's own id per
 * recipient (`results[0].messageId`); receipts come back under that id, so it wins.
 */
function recipientMessageId(body: unknown): string | undefined {
  const layers = isRecord(body) ? [body, body.data] : [];
  for (const layer of layers) {
    if (!isRecord(layer) || !Array.isArray(layer.results)) continue;
    const first: unknown = layer.results[0];
    if (isRecord(first) && typeof first.messageId === "string" && first.messageId.trim())
      return first.messageId;
  }
  return undefined;
}

export function parseWhatsAppResponse(body: unknown): { id: string; status: SmsStatus } {
  return {
    id: recipientMessageId(body) ?? requireString(body, MESSAGE_ID_KEYS, "message id"),
    status: sendStatus(body),
  };
}

export function parseEmailResponse(body: unknown): { messageId: string } {
  const refused = recipientRejection(body);
  if (refused) throw new IntegrationError("INVALID_REQUEST", `The email was refused: ${refused}`);
  return { messageId: requireString(body, MESSAGE_ID_KEYS, "message id") };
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
  whatsapp: "/v1/messaging/whatsapp/send",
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
  allowLive?: boolean;
}): { apiUrl: string; apiKey: string } {
  const apiUrl = settings.apiUrl?.trim();
  const apiKey = settings.apiKey?.trim();
  if (!apiUrl) throw new IntegrationError("CONFIG", "BALLOADS_API_URL is not set.");
  if (!apiKey) throw new IntegrationError("CONFIG", "BALLOADS_API_KEY is not set.");
  if (
    settings.appEnv !== "prod" &&
    !settings.allowLive &&
    !apiKey.startsWith(BALLOADS_TEST_KEY_PREFIX)
  ) {
    throw new IntegrationError(
      "CONFIG",
      `Only a BalloAds test key (${BALLOADS_TEST_KEY_PREFIX}...) may be used outside prod (APP_ENV=${settings.appEnv}), unless BALLOADS_ALLOW_LIVE=true.`,
    );
  }
  return { apiUrl, apiKey };
}

/** Header that carries the webhook signature in our first, assumed format (kept for the mock). */
export const BALLOADS_SIGNATURE_HEADER = "x-balloads-signature";
/**
 * The BalloAds Developer Portal's webhook headers (ballo-ads-backend-v2,
 * DevPortalWebhookService): `X-Ballo-Signature: sha256=<hex HMAC-SHA256 of the raw body>` and
 * `X-Ballo-Event: <event name>`. The event name is only in the header, not in the body.
 */
export const BALLO_SIGNATURE_HEADER = "x-ballo-signature";
export const BALLO_EVENT_HEADER = "x-ballo-event";

/**
 * A Developer Portal message event (`message.delivered`, `message.failed`), as ApiMessagingService
 * sends it: one per recipient of a send, keyed by the send's requestId. "Delivered" means
 * BalloAds handed it to the channel, which we show as Sent.
 */
const balloMessageEventSchema = z.object({
  requestId: z.string().min(1),
  channel: z.string().min(1),
  recipient: z.string().optional(),
  success: z.boolean().optional(),
  error: z.string().optional(),
  timestamp: z.string().optional(),
});

/** BalloAds' channel names (CampaignChannels: Sms, Email, WhatsApp, WhatsAppUtility) as ours. */
export function channelOfBalloChannel(name: string): MessageChannel {
  const n = name.toLowerCase();
  if (n === "email") return "email";
  if (n.startsWith("whatsapp")) return "whatsapp";
  return "sms";
}

/** True for the Developer Portal's "Send test" ping, which needs a 200 and nothing stored. */
export function isBalloPing(rawBody: string, eventHeader?: string | null): boolean {
  if (eventHeader === "test.ping") return true;
  try {
    const json: unknown = JSON.parse(rawBody);
    return (
      typeof json === "object" &&
      json !== null &&
      (json as { event?: unknown }).event === "test.ping"
    );
  } catch {
    return false;
  }
}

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
 * - delivery receipt: `{ event: "sms.status" | "email.status" | "whatsapp.status", id, status, recipients?, error?, occurredAt? }`
 *   where `id` is the message id the send call returned;
 * - reply: `{ event: "sms.reply" | "email.reply" | "whatsapp.reply", id?, from, message, subject?, inReplyTo?, occurredAt? }`
 *   where `id` is the provider's id of the inbound message (used to ignore redeliveries).
 */
export const balloAdsWebhookSchema = z.discriminatedUnion("event", [
  z.object({
    event: z.enum(["sms.status", "email.status", "whatsapp.status"]),
    id: z.string().min(1),
    status: z.string().min(1),
    recipients: z.array(z.string()).optional(),
    error: z.string().optional(),
    occurredAt: occurredAtSchema,
  }),
  z.object({
    event: z.enum(["sms.reply", "email.reply", "whatsapp.reply"]),
    id: z.string().min(1).optional(),
    from: z.string().min(1),
    message: z.string(),
    subject: z.string().optional(),
    inReplyTo: z.string().optional(),
    occurredAt: occurredAtSchema,
  }),
]);

export type MessageChannel = "sms" | "email" | "whatsapp";
type Channel = MessageChannel;

/** The channel a webhook event names by its prefix ("email.status" is email). */
export function channelOfWebhookEvent(event: string): Channel {
  if (event.startsWith("email.")) return "email";
  if (event.startsWith("whatsapp.")) return "whatsapp";
  return "sms";
}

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
export function parseBalloAdsWebhook(
  rawBody: string,
  eventHeader?: string | null,
): BalloAdsWebhookEvent | null {
  let json: unknown;
  try {
    json = JSON.parse(rawBody);
  } catch {
    return null;
  }
  // The real Developer Portal format: the event in X-Ballo-Event, the message in the body.
  if (eventHeader === "message.delivered" || eventHeader === "message.failed") {
    const m = balloMessageEventSchema.safeParse(json);
    if (!m.success) return null;
    const delivered = eventHeader === "message.delivered" && m.data.success !== false;
    return {
      type: "delivery",
      channel: channelOfBalloChannel(m.data.channel),
      messageId: m.data.requestId,
      status: delivered ? "SENT" : "FAILED",
      error: delivered ? undefined : (m.data.error ?? "BalloAds could not send it."),
      at: m.data.timestamp,
    };
  }
  const parsed = balloAdsWebhookSchema.safeParse(json);
  if (!parsed.success) return null;
  const w = parsed.data;
  const channel = channelOfWebhookEvent(w.event);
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

/** How to find the contact a reply came from: by email for email, by E.164 phone otherwise. */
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
  if (reply.channel === "whatsapp") return "WhatsApp reply";
  const subject = reply.subject?.trim();
  return subject ? `Email reply: ${subject}` : "Email reply";
}

// ---------------------------------------------------------------------------------------------
// ERP push on a won deal (E9-05)
// ---------------------------------------------------------------------------------------------

export type ErpProduct = { code: string; name: string; listPrice: number };

/**
 * One order line per product on the deal, quantity 1. The deal amount is split across the lines
 * in proportion to the products' list prices (evenly when they have none), in whole ngwee, so
 * the lines always add up to the deal amount. A deal without products is one line for the deal.
 */
export function splitOrderLines(
  deal: { name: string; amount: number; productCodes: readonly string[] },
  catalog: readonly ErpProduct[],
): ErpOrderLine[] {
  const byCode = new Map(catalog.map((p) => [p.code, p]));
  const codes = [...new Set(deal.productCodes)];
  if (codes.length === 0) {
    return [{ productCode: "DEAL", name: deal.name, quantity: 1, unitPrice: deal.amount }];
  }
  const weights = codes.map((c) => Math.max(0, byCode.get(c)?.listPrice ?? 0));
  const totalWeight = weights.reduce((a, b) => a + b, 0);
  const lines: ErpOrderLine[] = [];
  let allocated = 0;
  codes.forEach((code, i) => {
    const last = i === codes.length - 1;
    const share = totalWeight > 0 ? (weights[i] ?? 0) / totalWeight : 1 / codes.length;
    const unitPrice = last ? deal.amount - allocated : Math.floor(deal.amount * share);
    allocated += unitPrice;
    lines.push({ productCode: code, name: byCode.get(code)?.name ?? code, quantity: 1, unitPrice });
  });
  return lines;
}

/** The order the ERP gets when a deal is won: our deal id as the reference. */
export function buildErpOrder(
  deal: {
    id: string;
    name: string;
    amount: number;
    productCodes: readonly string[];
    account: { id: string; name: string };
  },
  catalog: readonly ErpProduct[],
): ErpOrder {
  const lineItems = splitOrderLines(deal, catalog);
  return {
    externalRef: deal.id,
    accountRef: deal.account.id,
    accountName: deal.account.name,
    lineItems,
    total: lineItems.reduce((sum, l) => sum + l.unitPrice * l.quantity, 0),
  };
}

// ---------------------------------------------------------------------------------------------
// Click-to-call and SMS (E9-06), eSPF sync (E9-07)
// ---------------------------------------------------------------------------------------------

/** "4m 12s", "45s", "1h 2m". */
export function formatCallDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rest = s % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${rest}s`;
  return `${rest}s`;
}

/** Assumed eSPF contract: the account and the product codes of its active services, sorted. */
export function buildEspfPayload(
  account: { id: string; name: string; sector: SectorKey },
  subscriptions: readonly { productCode: string; active: boolean }[],
): EspfAccountPayload {
  const services = [
    ...new Set(subscriptions.filter((s) => s.active).map((s) => s.productCode)),
  ].sort();
  return { externalRef: account.id, name: account.name, sector: account.sector, services };
}

// ---------------------------------------------------------------------------------------------
// Integrations tab (E9-04)
// ---------------------------------------------------------------------------------------------

export type IntegrationLogView = {
  id: string;
  at: Date;
  adapter: string;
  direction: string;
  failed: boolean;
  /** What was done, for example "pushOrder" or "sms.delivery". */
  op: string;
  /** The id the other system returned (ERP order, eSPF id, call or message id), if any. */
  ref: string | null;
  /** One line about the call: the error, the delivery status or the target. */
  detail: string;
};

function obj(v: unknown): Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : {};
}

function str(v: unknown): string | undefined {
  return typeof v === "string" && v ? v : undefined;
}

/** Reads the parts of an IntegrationLog payload the tab shows. Unknown shapes still render. */
export function summariseLogRow(row: {
  id: string;
  at: Date;
  adapter: string;
  direction: string;
  status: string;
  payload: unknown;
}): IntegrationLogView {
  const p = obj(row.payload);
  const response = obj(p.response);
  const request = obj(p.request);
  const error = obj(p.error);
  const event = obj(p.event);
  const eventName =
    str(event.type) && str(event.channel)
      ? `${String(event.channel).toLowerCase()}.${String(event.type)}`
      : undefined;
  const op = str(p.op) ?? eventName ?? (row.direction === "IN" ? "inbound" : "call");
  const ref =
    str(response.erpOrderId) ??
    str(response.espfId) ??
    str(response.invoiceRef) ??
    str(response.customerRef) ??
    str(response.callId) ??
    str(response.messageId) ??
    str(response.id) ??
    str(p.messageId) ??
    str(event.messageId) ??
    str(event.eventId) ??
    null;
  const failed = row.status !== "OK";
  const order = obj(request.order);
  const account = obj(request.account);
  const espfStatus = str(response.status);
  let detail: string;
  if (failed) {
    detail = str(error.message) ?? str(p.error) ?? str(p.reason) ?? "Failed";
  } else if (str(order.accountName)) {
    detail = `Order for ${str(order.accountName)}`;
  } else if (str(obj(request.chat).text)) {
    detail = `${str(obj(request.chat).channel) ?? "Chat"} · ${str(obj(request.chat).text)}`;
  } else if (str(obj(request.invoice).title)) {
    detail = `Invoice draft · ${str(obj(request.invoice).title)}`;
  } else if (str(obj(request.customer).name)) {
    detail = `Customer · ${str(obj(request.customer).name)}`;
  } else if (str(account.name)) {
    detail = `${str(account.name)}${espfStatus ? ` · ${espfStatus}` : ""}`;
  } else if (typeof response.durationSeconds === "number") {
    detail = `Call to ${str(request.to) ?? "contact"} · ${formatCallDuration(response.durationSeconds)}`;
  } else if (str(request.to)) {
    detail = `To ${str(request.to)}${espfStatus ? ` · ${espfStatus}` : ""}`;
  } else if (str(obj(request.email).to)) {
    detail = `To ${str(obj(request.email).to)}`;
  } else if (event.type === "delivery") {
    detail = `Delivery receipt · ${str(event.status) ?? "unknown"}`;
  } else if (event.type === "reply") {
    detail = `Reply from ${str(event.from) ?? "unknown sender"}`;
  } else if (str(p.summary)) {
    // Lead webhooks and channel connections (E13-05) write their own one-line summary.
    detail = str(p.summary) as string;
  } else {
    detail = "OK";
  }
  return {
    id: row.id,
    at: row.at,
    adapter: row.adapter,
    direction: row.direction,
    failed,
    op,
    ref,
    detail,
  };
}
