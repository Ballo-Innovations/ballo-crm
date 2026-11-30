// integrations module - Adapter interfaces, registry, mocks.
// Owner: Dev C | Epic: E9 (docs/04-delivery/03-tickets.csv)
//
// Pure business logic - no DB access, no I/O. Unit tests live next to this file
// (`service.test.ts`).

import type { AdapterFailure, EspfAccountStatus, IntegrationErrorCode, SmsStatus } from "./types";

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
