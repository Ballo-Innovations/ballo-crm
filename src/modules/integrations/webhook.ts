import {
  channelOfWebhookEvent,
  mapSmsStatus,
  isBalloPing,
  parseBalloAdsWebhook,
  replySenderMatch,
  replyTitle,
  verifyWebhookSignature,
  type BalloAdsDelivery,
  type BalloAdsReply,
  type BalloAdsWebhookEvent,
  type MessageChannel,
} from "./service";
import { webhookRefusal, type OrganisationAccess } from "@/lib/organisation-access";
import { isStopMessage } from "@/modules/privacy/service";

import {
  LOG_ADAPTER,
  LOG_DIRECTION,
  LOG_STATUS,
  type IntegrationLogWriter,
  type LogAdapter,
  type SmsStatus,
} from "./types";
import { verifyWithAny } from "./webhook-secrets/service";

/**
 * Inbound BalloAds webhook (E9-08): delivery receipts and replies. Verifies the HMAC first; an
 * unsigned or badly signed request gets 401 and writes nothing. A signed one for an organisation
 * that may not write is refused and writes nothing either: 403 when it is read-only after its
 * trial, the same 401 when it is suspended (E12-11, E12-14). Every other verified request writes
 * one IntegrationLog row (direction IN). Storage is injected (`WebhookStore`) so the decision
 * logic is unit-tested; `prismaWebhookStore` in webhook-store.ts is the real one.
 */

export type DeliveryUpdate = {
  messageId: string;
  status: SmsStatus;
  providerStatus: string;
  error?: string;
  at: Date;
};

export type ReplyEventInput = {
  accountId: string;
  contactId: string;
  channel: BalloAdsReply["channel"];
  title: string;
  body: string;
  occurredAt: Date;
  meta: Record<string, unknown>;
};

export type WebhookStore = {
  /**
   * Records the delivery status on the outbound message: the EngagementEvents and the OUT
   * IntegrationLog rows whose `messageId` matches. Returns how many records it updated.
   */
  recordDelivery(update: DeliveryUpdate): Promise<number>;
  findReplySender(
    match: ReturnType<typeof replySenderMatch>,
  ): Promise<{ contactId: string; accountId: string } | null>;
  replyAlreadyRecorded(providerEventId: string): Promise<boolean>;
  createReplyEvent(input: ReplyEventInput): Promise<{ id: string }>;
  /**
   * A reply from someone who is not a contact becomes a lead (E9-09). Optional: without it an
   * unknown sender is only logged, as before.
   */
  intakeLead?(input: ReplyLeadInput): Promise<{ outcome: string; leadId?: string }>;
  /**
   * The reply is an opt-out (STOP, or its Bemba or Nyanja form, E13-46): the sender goes on the
   * do-not-contact list and gets one confirmation. Optional, as intakeLead.
   */
  optOut?(input: {
    channel: BalloAdsReply["channel"];
    from: string;
  }): Promise<{ added: number; confirmed: boolean }>;
  /**
   * What the organisation may do right now. The real store always answers; a store without it
   * (a unit test's) is treated as having full access.
   */
  access?(): Promise<OrganisationAccess>;
};

export type ReplyLeadInput = {
  channel: BalloAdsReply["channel"];
  from: string;
  body: string;
  subject?: string;
  providerEventId?: string;
  at: Date;
};

export type WebhookResponse = {
  status: 200 | 400 | 401 | 403 | 500;
  body: { data: Record<string, unknown> } | { error: { code: string; message: string } };
};

export type WebhookDeps = {
  /**
   * The secret, or every secret accepted right now for this organisation (E12-19: its own, the
   * one it replaced during a rotation overlap, or the environment-wide one while it has none).
   * None means every request is refused.
   */
  secret: string | readonly string[] | undefined;
  /** Storage and log for the organisation the webhook URL names (ADR-005). */
  store: WebhookStore;
  log: IntegrationLogWriter;
  now?: () => Date;
};

const SOURCE = "balloads-webhook";

function channelAdapter(channel: MessageChannel): LogAdapter {
  return LOG_ADAPTER[channel];
}

/** Best guess at the channel of an unrecognised body, from its `event` prefix (else SMS). */
function peekChannel(rawBody: string): MessageChannel {
  try {
    const json: unknown = JSON.parse(rawBody);
    const event =
      typeof json === "object" && json !== null && "event" in json ? json.event : undefined;
    return typeof event === "string" ? channelOfWebhookEvent(event) : "sms";
  } catch {
    return "sms";
  }
}

async function handleDelivery(
  event: BalloAdsDelivery,
  store: WebhookStore,
  now: Date,
): Promise<Record<string, unknown>> {
  const status = mapSmsStatus(event.status);
  const updated = await store.recordDelivery({
    messageId: event.messageId,
    status,
    providerStatus: event.status,
    error: event.error,
    at: event.at ? new Date(event.at) : now,
  });
  return { type: "delivery", messageId: event.messageId, status, updated };
}

async function handleReply(
  event: BalloAdsReply,
  store: WebhookStore,
  now: Date,
): Promise<Record<string, unknown>> {
  const base = { type: "reply", channel: event.channel, from: event.from };
  if (event.eventId && (await store.replyAlreadyRecorded(event.eventId))) {
    return { ...base, duplicate: true, engagementEventId: null };
  }
  const stop =
    store.optOut && isStopMessage(event.body || event.subject)
      ? await store.optOut({ channel: event.channel, from: event.from })
      : null;
  const sender = await store.findReplySender(replySenderMatch(event));
  if (!sender) {
    const unmatched = { ...base, matched: false, engagementEventId: null };
    // An opt-out from someone we do not know is not a lead.
    if (stop) return { ...unmatched, optOut: stop };
    if (!store.intakeLead) return unmatched;
    try {
      const lead = await store.intakeLead({
        channel: event.channel,
        from: event.from,
        body: event.body,
        subject: event.subject,
        providerEventId: event.eventId,
        at: event.at ? new Date(event.at) : now,
      });
      return { ...unmatched, lead };
    } catch (err) {
      // The reply is still logged; a failed lead never fails the webhook.
      const error = err instanceof Error ? err.message : String(err);
      return { ...unmatched, lead: { outcome: "FAILED", error } };
    }
  }

  const created = await store.createReplyEvent({
    accountId: sender.accountId,
    contactId: sender.contactId,
    channel: event.channel,
    title: replyTitle(event),
    body: event.body,
    occurredAt: event.at ? new Date(event.at) : now,
    meta: {
      provider: "balloads",
      direction: LOG_DIRECTION.in,
      channel: event.channel,
      from: event.from,
      inReplyTo: event.inReplyTo,
      providerEventId: event.eventId,
      // E9-10: a new reply shows as unread on /messages until someone opens the conversation.
      unread: true,
    },
  });
  return {
    ...base,
    matched: true,
    ...sender,
    engagementEventId: created.id,
    ...(stop ? { optOut: stop } : {}),
  };
}

/** Never throws: storage errors become a 500 (BalloAds may retry), logged as FAILED. */
export async function handleBalloAdsWebhook(
  input: {
    rawBody: string;
    signature: string | null;
    /** X-Ballo-Event from the BalloAds Developer Portal; absent in the older assumed format. */
    event?: string | null;
  },
  deps: WebhookDeps,
): Promise<WebhookResponse> {
  const secrets = deps.secret === undefined ? [] : [deps.secret].flat();
  const signed = verifyWithAny(secrets, (secret) =>
    verifyWebhookSignature(input.rawBody, input.signature, secret),
  );
  if (!signed) {
    return {
      status: 401,
      body: { error: { code: "UNAUTHENTICATED", message: "Invalid or missing signature." } },
    };
  }

  const refusal = webhookRefusal((await deps.store.access?.()) ?? "FULL");
  if (refusal) return refusal;

  const log = deps.log;
  const now = (deps.now ?? (() => new Date()))();
  const writeLog = async (adapter: LogAdapter, ok: boolean, payload: Record<string, unknown>) => {
    try {
      await log({
        adapter,
        direction: LOG_DIRECTION.in,
        status: ok ? LOG_STATUS.ok : LOG_STATUS.failed,
        payload: { source: SOURCE, ...payload },
      });
    } catch {
      // Best effort: the webhook outcome does not depend on the log row.
    }
  };

  // The Developer Portal's "Send test": signed, nothing to store.
  if (isBalloPing(input.rawBody, input.event)) {
    await writeLog(LOG_ADAPTER.sms, true, { event: "test.ping" });
    return { status: 200, body: { data: { pong: true } } };
  }

  const event = parseBalloAdsWebhook(input.rawBody, input.event);
  if (!event) {
    await writeLog(channelAdapter(peekChannel(input.rawBody)), false, {
      error: "Unrecognised webhook payload.",
      raw: input.rawBody.slice(0, 2000),
    });
    return {
      status: 400,
      body: { error: { code: "VALIDATION", message: "Unrecognised webhook payload." } },
    };
  }

  const adapter = channelAdapter(event.channel);
  try {
    const outcome =
      event.type === "delivery"
        ? await handleDelivery(event, deps.store, now)
        : await handleReply(event, deps.store, now);
    const failedDelivery = event.type === "delivery" && outcome.status === "FAILED";
    await writeLog(adapter, !failedDelivery, { event, outcome });
    return { status: 200, body: { data: outcome } };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await writeLog(adapter, false, { event, error: message });
    return {
      status: 500,
      body: { error: { code: "INTERNAL", message: "Could not process the webhook." } },
    };
  }
}

/**
 * One reply or delivery receipt that did not come through the BalloAds webhook: WhatsApp on the
 * organisation's own number (Meta Cloud API). Handled exactly like a BalloAds one: a reply lands
 * in the inbox (or makes a lead), a receipt updates the message's status. Logged; never throws.
 */
export async function handleMessagingEvent(
  event: BalloAdsWebhookEvent,
  deps: { store: WebhookStore; log: IntegrationLogWriter; now?: () => Date; source: string },
): Promise<Record<string, unknown>> {
  const now = deps.now?.() ?? new Date();
  const adapter = channelAdapter(event.channel);
  const writeLog = (ok: boolean, payload: Record<string, unknown>) =>
    deps
      .log({
        adapter,
        direction: LOG_DIRECTION.in,
        status: ok ? LOG_STATUS.ok : LOG_STATUS.failed,
        payload: { source: deps.source, ...payload },
      })
      .catch(() => undefined);
  try {
    const outcome =
      event.type === "delivery"
        ? await handleDelivery(event, deps.store, now)
        : await handleReply(event, deps.store, now);
    await writeLog(!(event.type === "delivery" && outcome.status === "FAILED"), {
      event,
      outcome,
    });
    return outcome;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await writeLog(false, { event, error: message });
    return { type: event.type, error: message };
  }
}
