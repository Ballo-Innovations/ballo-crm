// WhatsApp Business on the organisation's own number (ported from BalloAds' Embedded Signup).
// Pure helpers only: what the Meta Graph API is sent and what its answers mean.

/** Meta's error code when free text is sent outside the 24-hour customer service window. */
export const OUTSIDE_WINDOW_CODE = 131047;
/** Meta's error code when the number is already registered for the Cloud API. */
const ALREADY_REGISTERED_CODE = 133010;

const DEFAULT_GRAPH_VERSION = "v21.0";

/** The Graph API version in a base URL such as https://graph.facebook.com/v21.0. */
export function graphVersionOf(url: string | null | undefined): string {
  const last = (url ?? "").trim().replace(/\/+$/, "").split("/").pop() ?? "";
  return /^v\d+(\.\d+)?$/.test(last) ? last : DEFAULT_GRAPH_VERSION;
}

/** Whether Embedded Signup can run on this server: a Meta app with its secret and a config id. */
export function signupAvailable(s: {
  mode: "mock" | "live";
  appId?: string | null;
  appSecret?: string | null;
  configId?: string | null;
  key?: string | null;
}): boolean {
  if (!s.key) return false;
  if (s.mode === "mock") return true;
  return !!(s.appId && s.appSecret && s.configId);
}

function rec(v: unknown): Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : {};
}

/** Meta's error object from an answer body, when there is one. */
function metaError(body: unknown): { code: number | null; message: string | null } {
  const err = rec(rec(body).error);
  const code = Number(err.code);
  const message = typeof err.message === "string" && err.message.trim() ? err.message : null;
  return { code: Number.isFinite(code) ? code : null, message };
}

/** A person-readable reason for a refused Graph call. */
export function metaFailureMessage(body: unknown, fallback = "Meta refused the request."): string {
  return metaError(body).message ?? fallback;
}

/** Registering a number that already is registered is not a failure. */
export function isAlreadyRegistered(status: number, body: unknown): boolean {
  if (status !== 400) return false;
  const { code, message } = metaError(body);
  return code === ALREADY_REGISTERED_CODE || /already registered/i.test(message ?? "");
}

/** Free text refused because the person has not written in the last 24 hours. */
export function isOutsideWindow(body: unknown): boolean {
  return metaError(body).code === OUTSIDE_WINDOW_CODE;
}

/** A recipient as the Cloud API takes it: digits only, country code first, no plus. */
export function cloudRecipient(phone: string): string {
  return phone.replace(/\D+/g, "");
}

/** The body of a free-text message from the organisation's own number. */
export function cloudTextMessage(to: string, body: string, title?: string | null) {
  const head = title?.trim();
  const text = head && !body.trim().startsWith(head) ? `*${head}*\n${body.trim()}` : body.trim();
  return {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: cloudRecipient(to),
    type: "text",
    text: { preview_url: true, body: text },
  };
}

/** The message id Meta gave a sent message, or null. */
export function cloudMessageId(body: unknown): string | null {
  const first = rec(
    (Array.isArray(rec(body).messages) ? (rec(body).messages as unknown[]) : [])[0],
  );
  return typeof first.id === "string" && first.id ? first.id : null;
}

/** A six-digit two-step verification PIN: the one given, else a random one. */
export function twoStepPin(given: string | null | undefined, random: () => number): string {
  const p = given?.trim();
  if (p && /^\d{6}$/.test(p)) return p;
  return String(Math.floor(random() * 1_000_000)).padStart(6, "0");
}

/** "Connected" when the number can send; "needs attention" once its token has expired. */
export function numberHealth(
  tokenExpiresAt: Date | null,
  now: Date,
): "CONNECTED" | "EXPIRING" | "EXPIRED" {
  if (!tokenExpiresAt) return "CONNECTED";
  const left = tokenExpiresAt.getTime() - now.getTime();
  if (left <= 0) return "EXPIRED";
  return left < 7 * 24 * 3600 * 1000 ? "EXPIRING" : "CONNECTED";
}

/** A reply or delivery receipt for one message, in the shape the inbox webhook already handles. */
export type CloudEvent =
  | {
      type: "delivery";
      channel: "whatsapp";
      messageId: string;
      status: string;
      error?: string;
      at?: string;
    }
  | {
      type: "reply";
      channel: "whatsapp";
      eventId: string;
      from: string;
      body: string;
      at?: string;
    };

// Meta's statuses as the words the shared status map knows ("read" is delivered, and more).
const CLOUD_STATUS: Record<string, string> = {
  sent: "SENT",
  delivered: "DELIVERED",
  read: "DELIVERED",
  failed: "FAILED",
};

function isoFromSeconds(ts: unknown): string | undefined {
  const s = Number(ts);
  return Number.isFinite(s) && s > 0 ? new Date(s * 1000).toISOString() : undefined;
}

/** The readable text of an inbound message of any type. */
function inboundText(m: Record<string, unknown>): string {
  const type = typeof m.type === "string" ? m.type : "message";
  const text = rec(m.text).body;
  if (typeof text === "string" && text.trim()) return text;
  const button = rec(m.button).text;
  if (typeof button === "string" && button.trim()) return button;
  const inter = rec(m.interactive);
  const pick = rec(inter.button_reply).title ?? rec(inter.list_reply).title;
  if (typeof pick === "string" && pick.trim()) return pick;
  const caption = rec(m[type]).caption;
  if (typeof caption === "string" && caption.trim()) return `[${type}] ${caption}`;
  return `[${type}]`;
}

/**
 * The replies and receipts in a Meta `whatsapp_business_account` webhook, per receiving number.
 * Anything that is not a `messages` change is left out.
 */
export function cloudWebhookEvents(
  payload: unknown,
): { phoneNumberId: string; events: CloudEvent[] }[] {
  const out: { phoneNumberId: string; events: CloudEvent[] }[] = [];
  const entries = rec(payload).entry;
  for (const entry of Array.isArray(entries) ? entries : []) {
    const changes = rec(entry).changes;
    for (const change of Array.isArray(changes) ? changes : []) {
      const c = rec(change);
      if (c.field !== "messages") continue;
      const value = rec(c.value);
      const phoneNumberId = rec(value.metadata).phone_number_id;
      if (typeof phoneNumberId !== "string" && typeof phoneNumberId !== "number") continue;
      const events: CloudEvent[] = [];
      for (const raw of Array.isArray(value.messages) ? value.messages : []) {
        const m = rec(raw);
        if (typeof m.id !== "string" || typeof m.from !== "string") continue;
        events.push({
          type: "reply",
          channel: "whatsapp",
          eventId: m.id,
          from: m.from.startsWith("+") ? m.from : `+${m.from}`,
          body: inboundText(m),
          at: isoFromSeconds(m.timestamp),
        });
      }
      for (const raw of Array.isArray(value.statuses) ? value.statuses : []) {
        const s = rec(raw);
        if (typeof s.id !== "string" || typeof s.status !== "string") continue;
        const err = rec((Array.isArray(s.errors) ? s.errors : [])[0]);
        const reason = rec(err.error_data).details ?? err.title ?? err.message;
        events.push({
          type: "delivery",
          channel: "whatsapp",
          messageId: s.id,
          status: CLOUD_STATUS[s.status] ?? s.status.toUpperCase(),
          ...(typeof reason === "string" ? { error: reason } : {}),
          at: isoFromSeconds(s.timestamp),
        });
      }
      if (events.length) out.push({ phoneNumberId: String(phoneNumberId), events });
    }
  }
  return out;
}
