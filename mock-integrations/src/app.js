// Mock integrations service (ticket E9-02). Spec: docs/02-architecture/04-integrations-adapters.md
//
// SMS, email and WhatsApp mirror the BalloAds API: the same paths (/v1/messaging/sms/send,
// /v1/messaging/email/send and /v1/messaging/whatsapp/send, plus the short /sms, /email/send and
// /whatsapp/send aliases), the same request
// bodies, an accepted-and-ignored `x-api-key` header and 400 problem JSON with `detail`. Only the
// base URL differs between INTEGRATION_MODE=mock and live. The success bodies and the receipt
// webhook are our assumption until BalloAds confirms them (open questions in the spec).
import { createHmac, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";

import express from "express";

/** Delay between accepting an SMS and posting its delivery receipt to the app. */
export const RECEIPT_DELAY_MS = 2000;

/** Delay between asking for a mobile money payment and the payer "approving" it (E12-10). */
export const PAYMENT_DELAY_MS = 3000;

/**
 * Payer numbers with a fixed outcome, like Lipila's sandbox (lipila_flutter: 0977000001 success,
 * 0977000002 failure, 0977000003 pending). Matched on the last nine digits; any other number
 * succeeds.
 */
export const PAYMENT_OUTCOMES = { 977000002: "Failed", 977000003: "Pending" };

const WEBHOOK_TIMEOUT_MS = 5000;

const TITLES = { 400: "Bad Request", 404: "Not Found", 500: "Internal Server Error" };

/**
 * @typedef {object} MockOptions
 * @property {string} [webhookUrl] Base URL of the app's webhooks (APP_WEBHOOK_URL). SMS delivery
 *   receipts are posted to `${webhookUrl}/balloads`. No URL: no receipts are sent.
 * @property {string} [webhookSecret] Signs receipts (HMAC-SHA256 of the body) when set.
 * @property {number} [receiptDelayMs] Defaults to RECEIPT_DELAY_MS.
 * @property {number} [autoReplyMs] When set, a WhatsApp message gets a reply from its recipient
 *   this many ms after its receipt (MOCK_AUTO_REPLY_MS), so a demo shows an inbound message.
 * @property {string} [lipilaWebhookSecret] Signs payment callbacks (Standard Webhooks, base64
 *   secret) when set, the way we assume Lipila does.
 * @property {number} [paymentDelayMs] Defaults to PAYMENT_DELAY_MS.
 * @property {(entry: Record<string, unknown>) => void} [log] Defaults to one JSON line on stdout.
 * @property {() => number} [random] Random source in [0, 1), injectable for tests.
 * @property {string} [feedsDir] Lead source feeds (E13-05): one `<key>.json` per source, copied
 *   from the app's fixtures by scripts/sync-lead-feeds.mjs. Defaults to ../feeds.
 * @property {number} [tokenLifetimeSeconds] Lifetime of a mock OAuth access token (E13-05).
 */

/** How long a mock OAuth access token lasts: 60 days, like a Meta long-lived token. */
export const TOKEN_LIFETIME_SECONDS = 60 * 24 * 3600;

/** The kinds of account each mock OAuth provider grants (BalloCRM's ChannelProvider values). */
export const OAUTH_ACCOUNTS = {
  meta: ["FACEBOOK", "INSTAGRAM", "WHATSAPP"],
  linkedin: ["LINKEDIN"],
  tiktok: ["TIKTOK"],
};

/** @param {Record<string, unknown>} entry */
function stdoutLog(entry) {
  process.stdout.write(`${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`);
}

/**
 * @param {import("express").Response} res
 * @param {number} status
 * @param {string} detail
 */
function problem(res, status, detail) {
  res
    .status(status)
    .type("application/problem+json")
    .json({ type: "about:blank", title: TITLES[status] ?? "Error", status, detail });
}

/** @param {unknown} value */
function isNonEmptyString(value) {
  return typeof value === "string" && value.trim().length > 0;
}

/** @param {unknown} value */
function isRecipientList(value) {
  return Array.isArray(value) && value.length > 0 && value.every(isNonEmptyString);
}

/**
 * The eSPF account as the API returns it, without the mock's read counter.
 * @param {{ espfId: string, status: string, externalRef: string, name: string, sector: unknown, services: unknown }} account
 */
function toPublic(account) {
  const { espfId, status, externalRef, name, sector, services } = account;
  return { espfId, status, externalRef, name, sector, services };
}

/**
 * "sms" for "sms.status", "whatsapp" for "whatsapp.reply": the channel a webhook body is about.
 * @param {Record<string, unknown>} receipt
 */
function channelOf(receipt) {
  return typeof receipt.event === "string" ? receipt.event.split(".")[0] : "sms";
}

/**
 * `v1,<base64 HMAC-SHA256 of "id.timestamp.body">` keyed with the base64-decoded secret: the
 * Standard Webhooks signature payrail expects from Lipila. Must match the app's
 * src/modules/integrations/adapters/lipila/webhook.ts.
 * @param {string} id @param {string} timestamp @param {string} body @param {string} secret
 */
export function signLipilaCallback(id, timestamp, body, secret) {
  const key = Buffer.from(secret.trim().replace(/^whsec_/, ""), "base64");
  return `v1,${createHmac("sha256", key).update(`${id}.${timestamp}.${body}`).digest("base64")}`;
}

/**
 * Where a payment callback goes. With APP_WEBHOOK_URL set (compose, where the app's own public
 * address is not reachable from this container) the path becomes `${webhookUrl}/lipila` and
 * keeps the query (`?org=<slug>`); otherwise the callbackUrl the app gave.
 * @param {string} callbackUrl @param {string | undefined} webhookUrl
 */
function callbackTarget(callbackUrl, webhookUrl) {
  if (!webhookUrl) return callbackUrl;
  const query = new URL(callbackUrl).search;
  return `${webhookUrl.replace(/\/+$/, "")}/lipila${query}`;
}

/** @param {string} accountNumber */
function paymentOutcome(accountNumber) {
  return PAYMENT_OUTCOMES[accountNumber.replace(/\D/g, "").slice(-9)] ?? "Successful";
}

/**
 * A payment as Lipila returns it (fields from lipila_flutter and the lipila-mcp callback example).
 * The same shape answers the request, the status check and the callback.
 * @param {Record<string, unknown>} p
 */
function publicPayment(p) {
  return {
    referenceId: p.referenceId,
    amount: p.amount,
    currency: p.currency,
    accountNumber: p.accountNumber,
    status: p.status,
    paymentType: "MobileMoney",
    type: "Collection",
    identifier: p.identifier,
    externalId: p.identifier,
    message: p.message,
  };
}

/** @param {string} prefix */
function sequence(prefix) {
  let next = 1000;
  return () => {
    next += 1;
    return `${prefix}-${String(next).padStart(4, "0")}`;
  };
}

/** @param {MockOptions} [options] */
export function createApp(options = {}) {
  const {
    webhookUrl,
    webhookSecret,
    receiptDelayMs = RECEIPT_DELAY_MS,
    autoReplyMs,
    log = stdoutLog,
    random = Math.random,
    lipilaWebhookSecret,
    paymentDelayMs = PAYMENT_DELAY_MS,
    feedsDir = new URL("../feeds/", import.meta.url).pathname,
    tokenLifetimeSeconds = TOKEN_LIFETIME_SECONDS,
  } = options;

  /** Mock OAuth grants by code and by refresh token, and revoked tokens (E13-05). */
  const grants = new Map();
  const refreshTokens = new Map();
  /** @type {Set<string>} */
  const subscriptions = new Set();

  /** Mobile money collections by referenceId (in memory, like everything else here). */
  const payments = new Map();

  const nextErpId = sequence("ERP");
  const nextEspfId = sequence("ESPF");
  /** @type {Map<string, { espfId: string, status: string, reads: number, externalRef: string, name: string, sector: unknown, services: unknown }>} */
  const espfAccounts = new Map();

  /**
   * Posts the delivery receipt for an SMS. Any failure is logged and swallowed: the mock must
   * keep running when the app is down or rejects the call.
   * @param {Record<string, unknown>} receipt
   */
  async function postReceipt(receipt) {
    if (!webhookUrl) return;
    const body = JSON.stringify(receipt);
    /** @type {Record<string, string>} */
    const headers = { "content-type": "application/json" };
    if (webhookSecret) {
      const signature = createHmac("sha256", webhookSecret).update(body).digest("hex");
      headers["x-balloads-signature"] = `sha256=${signature}`;
    }
    const target = `${webhookUrl.replace(/\/+$/, "")}/balloads`;
    try {
      const res = await fetch(target, {
        method: "POST",
        headers,
        body,
        signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`webhook answered ${res.status}`);
      log({ event: `${channelOf(receipt)}.receipt_sent`, id: receipt.id, target });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      log({ event: `${channelOf(receipt)}.receipt_failed`, id: receipt.id, target, reason });
    }
  }

  /**
   * Posts a payment's outcome to the callbackUrl it was asked with. Failures are logged and
   * swallowed: the app also asks for the status itself, so a lost callback loses nothing.
   * @param {Record<string, unknown>} payment
   */
  async function postPaymentCallback(payment) {
    if (typeof payment.callbackUrl !== "string") return;
    const body = JSON.stringify(publicPayment(payment));
    /** @type {Record<string, string>} */
    const headers = { "content-type": "application/json" };
    if (lipilaWebhookSecret) {
      const id = `evt_${randomUUID()}`;
      const timestamp = String(Math.floor(Date.now() / 1000));
      headers["webhook-id"] = id;
      headers["webhook-timestamp"] = timestamp;
      headers["webhook-signature"] = signLipilaCallback(id, timestamp, body, lipilaWebhookSecret);
    }
    let target = payment.callbackUrl;
    try {
      target = callbackTarget(payment.callbackUrl, webhookUrl);
      const res = await fetch(target, {
        method: "POST",
        headers,
        body,
        signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`callback answered ${res.status}`);
      log({ event: "payment.callback_sent", referenceId: payment.referenceId, target });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      log({ event: "payment.callback_failed", referenceId: payment.referenceId, target, reason });
    }
  }

  /** @type {Map<string, string>} */
  const accountingRefs = new Map();
  /** @type {Map<string, object>} */
  const calls = new Map();

  const app = express();
  app.disable("x-powered-by");
  app.use(express.json());

  app.get("/health", (_req, res) => {
    res.json({ status: "ok", service: "mock-integrations" });
  });

  // SMS: BalloAds body { message, recipients[] }.
  app.post(["/sms", "/v1/messaging/sms/send"], (req, res) => {
    const { message, recipients } = req.body ?? {};
    if (!isNonEmptyString(message)) return problem(res, 400, "A message is required.");
    if (!isRecipientList(recipients)) {
      return problem(res, 400, "At least one recipient is required.");
    }
    const id = `sms_${randomUUID()}`;
    const createdAt = new Date().toISOString();
    log({ event: "sms.queued", id, recipients });
    setTimeout(() => {
      void postReceipt({
        event: "sms.status",
        id,
        status: "SENT",
        recipients,
        occurredAt: new Date().toISOString(),
      });
    }, receiptDelayMs);
    res.json({ id, status: "QUEUED", message, recipients, createdAt });
  });

  // Telephony: { to, from, voicemail? } -> a call that has already ended. Most are answered and
  // last 1 to 6 minutes. A number ending 01 is not answered, 02 is busy and 03 goes to
  // voicemail, so every outcome can be shown without a real phone (E14-11).
  app.post("/telephony/call", (req, res) => {
    const { to, from, voicemail } = req.body ?? {};
    if (!isNonEmptyString(to)) return problem(res, 400, "A number to call is required.");
    const tail = String(to).replace(/\D/g, "").slice(-2);
    const outcome =
      tail === "01"
        ? "NO_ANSWER"
        : tail === "02"
          ? "BUSY"
          : tail === "03"
            ? "VOICEMAIL"
            : "ANSWERED";
    const durationSeconds = outcome === "ANSWERED" ? 60 + Math.floor(random() * 301) : 0;
    const callId = `call_${randomUUID()}`;
    const call = {
      callId,
      to,
      from: typeof from === "string" ? from : null,
      status: "COMPLETED",
      outcome,
      durationSeconds,
      voicemailLeft:
        isNonEmptyString(voicemail) && (outcome === "VOICEMAIL" || outcome === "NO_ANSWER"),
      startedAt: new Date().toISOString(),
    };
    calls.set(callId, call);
    log({ event: "telephony.call", callId, to, outcome, durationSeconds });
    res.json(call);
  });

  app.get("/telephony/calls/:callId", (req, res) => {
    const call = calls.get(req.params.callId);
    if (!call) return problem(res, 404, "No such call.");
    res.json(call);
  });

  // ERP: echoes the order's line items with a new ERP-xxxx id.
  app.post("/erp/orders", (req, res) => {
    const { externalRef = null, accountName = null, lineItems } = req.body ?? {};
    if (!Array.isArray(lineItems) || lineItems.length === 0) {
      return problem(res, 400, "At least one line item is required.");
    }
    const erpOrderId = nextErpId();
    log({ event: "erp.order", erpOrderId, externalRef, lines: lineItems.length });
    res.status(201).json({ erpOrderId, status: "ACCEPTED", externalRef, accountName, lineItems });
  });

  // Team chat (E18-06): keeps nothing, answers with an id. A text is required.
  app.post("/chat/messages", (req, res) => {
    const { channel = null, text } = req.body ?? {};
    if (typeof text !== "string" || !text.trim()) {
      return problem(res, 400, "A message text is required.");
    }
    const messageId = `CHAT-${randomUUID().slice(0, 8)}`;
    log({ event: "chat.message", messageId, channel });
    res.status(201).json({ messageId, channel, status: "POSTED" });
  });

  // Accounting (E18-06, assumed contract): customers and invoice drafts. The same externalRef
  // is the same record, so a retry never makes a second customer or a second draft.
  app.post("/accounting/customers", (req, res) => {
    const { externalRef, name } = req.body ?? {};
    if (typeof name !== "string" || !name.trim()) {
      return problem(res, 400, "A customer name is required.");
    }
    const key = `customer:${externalRef ?? name}`;
    const customerRef = accountingRefs.get(key) ?? `CUS-${randomUUID().slice(0, 8)}`;
    accountingRefs.set(key, customerRef);
    log({ event: "accounting.customer", customerRef, externalRef: externalRef ?? null });
    res.status(201).json({ customerRef, name });
  });

  app.post("/accounting/invoices", (req, res) => {
    const { externalRef, customerRef, lines, total } = req.body ?? {};
    if (typeof customerRef !== "string" || !customerRef) {
      return problem(res, 400, "A customer reference is required.");
    }
    if (!Array.isArray(lines) || lines.length === 0) {
      return problem(res, 400, "At least one invoice line is required.");
    }
    const key = `invoice:${externalRef ?? randomUUID()}`;
    const invoiceRef = accountingRefs.get(key) ?? `INV-${randomUUID().slice(0, 8)}`;
    accountingRefs.set(key, invoiceRef);
    log({ event: "accounting.invoice", invoiceRef, externalRef: externalRef ?? null, total });
    res.status(201).json({ invoiceRef, customerRef, status: "DRAFT", total: total ?? null });
  });

  // eSPF (assumed contract): { externalRef, name, sector, services[] }.
  app.post("/espf/accounts", (req, res) => {
    const { externalRef, name, sector = null, services = [] } = req.body ?? {};
    if (!isNonEmptyString(externalRef) || !isNonEmptyString(name)) {
      return problem(res, 400, "externalRef and name are required.");
    }
    const existing = [...espfAccounts.values()].find((a) => a.externalRef === externalRef);
    const account = existing ?? { espfId: nextEspfId(), status: "ACTIVE", reads: 0 };
    Object.assign(account, { externalRef, name, sector, services });
    espfAccounts.set(account.espfId, account);
    log({ event: "espf.sync", espfId: account.espfId, externalRef });
    res.status(existing ? 200 : 201).json(toPublic(account));
  });

  app.get("/espf/accounts", (_req, res) => {
    res.json({ accounts: [...espfAccounts.values()].map(toPublic) });
  });

  // Reads of one account alternate its status: ACTIVE, SUSPENDED, ACTIVE, ...
  app.get("/espf/accounts/:espfId", (req, res) => {
    const account = espfAccounts.get(req.params.espfId);
    if (!account) return problem(res, 404, "Unknown eSPF account.");
    const status = account.reads % 2 === 0 ? "ACTIVE" : "SUSPENDED";
    account.reads += 1;
    account.status = status;
    res.json({ espfId: account.espfId, status });
  });

  // Email: BalloAds body { recipients[], subject?, templateId | htmlBody | message, variables? }.
  app.post(["/email/send", "/v1/messaging/email/send"], (req, res) => {
    const { recipients, subject = null, templateId, htmlBody, message } = req.body ?? {};
    if (!isRecipientList(recipients)) {
      return problem(res, 400, "At least one recipient is required.");
    }
    if (![templateId, htmlBody, message].some(isNonEmptyString)) {
      return problem(res, 400, "One of templateId, htmlBody or message is required.");
    }
    const messageId = `email_${randomUUID()}`;
    log({ event: "email.sent", messageId, recipients, subject });
    res.json({ messageId, status: "QUEUED", recipients, createdAt: new Date().toISOString() });
  });

  // WhatsApp: BalloAds body { message, subject, recipients[] }; `subject` is the template header.
  app.post(["/whatsapp/send", "/v1/messaging/whatsapp/send"], (req, res) => {
    const { message, subject = null, recipients } = req.body ?? {};
    if (!isNonEmptyString(message)) return problem(res, 400, "A message is required.");
    if (!isRecipientList(recipients)) {
      return problem(res, 400, "At least one recipient is required.");
    }
    const id = `wa_${randomUUID()}`;
    log({ event: "whatsapp.queued", id, recipients, subject });
    setTimeout(() => {
      void postReceipt({
        event: "whatsapp.status",
        id,
        status: "SENT",
        recipients,
        occurredAt: new Date().toISOString(),
      });
      if (autoReplyMs !== undefined && autoReplyMs >= 0) {
        setTimeout(() => {
          void postReceipt({
            event: "whatsapp.reply",
            id: `wa_in_${randomUUID()}`,
            from: recipients[0],
            message: "Thanks, received. I'll get back to you today.",
            inReplyTo: id,
            occurredAt: new Date().toISOString(),
          });
        }, autoReplyMs);
      }
    }, receiptDelayMs);
    res.json({
      id,
      status: "QUEUED",
      message,
      subject,
      recipients,
      createdAt: new Date().toISOString(),
    });
  });

  // Lead source feeds (E13-05): each source's recorded fixtures, as the app's mock mode reads
  // them. A key with no feed is 404.
  app.get("/leadgen/feeds/:source", (req, res) => {
    const key = String(req.params.source);
    if (!/^[a-z0-9-]+$/.test(key)) return problem(res, 404, "There is no such feed.");
    const file = `${feedsDir.replace(/\/+$/, "")}/${key}.json`;
    if (!existsSync(file)) return problem(res, 404, "There is no such feed.");
    res.type("application/json").send(readFileSync(file, "utf8"));
  });

  // OAuth for the platform apps (E13-05): a simplified common protocol for Meta, LinkedIn and
  // TikTok. The app skips the consent screen in mock mode and brings its own `mock_...` code;
  // each code grants one fresh account of every kind the provider has, so two organisations
  // never get the same account id.
  app.post("/oauth/:provider/token", (req, res) => {
    const provider = String(req.params.provider);
    const kinds = OAUTH_ACCOUNTS[provider];
    if (!kinds) return problem(res, 404, "Unknown provider.");
    const { code, refresh_token: refresh } = req.body ?? {};
    if (isNonEmptyString(refresh)) {
      const grant = refreshTokens.get(refresh);
      if (!grant) return problem(res, 400, "Unknown refresh token.");
      refreshTokens.delete(refresh);
      const fresh = {
        ...grant,
        access_token: `mock_at_${randomUUID()}`,
        refresh_token: `mock_rt_${randomUUID()}`,
      };
      refreshTokens.set(fresh.refresh_token, fresh);
      log({ event: "oauth.refreshed", provider });
      return res.json({ ...fresh, expires_in: tokenLifetimeSeconds });
    }
    if (!isNonEmptyString(code)) return problem(res, 400, "A code is required.");
    let grant = grants.get(code);
    if (!grant) {
      const tag = randomUUID().slice(0, 8);
      grant = {
        access_token: `mock_at_${randomUUID()}`,
        refresh_token: `mock_rt_${randomUUID()}`,
        accounts: kinds.map((kind) => ({
          provider: kind,
          id: `mock-${kind.toLowerCase()}-${tag}`,
          name: `Mock ${kind.charAt(0)}${kind.slice(1).toLowerCase()} ${tag}`,
        })),
      };
      grants.set(code, grant);
      refreshTokens.set(grant.refresh_token, grant);
    }
    log({ event: "oauth.granted", provider, accounts: grant.accounts.length });
    res.json({ ...grant, expires_in: tokenLifetimeSeconds });
  });

  app.post("/oauth/:provider/revoke", (req, res) => {
    const { account } = req.body ?? {};
    subscriptions.delete(String(account));
    log({ event: "oauth.revoked", provider: req.params.provider, account });
    res.json({ revoked: true });
  });

  app.post("/oauth/:provider/subscriptions", (req, res) => {
    const { account, action } = req.body ?? {};
    if (!isNonEmptyString(account)) return problem(res, 400, "An account is required.");
    if (action === "unsubscribe") subscriptions.delete(account);
    else subscriptions.add(account);
    log({ event: `oauth.${action === "unsubscribe" ? "unsubscribed" : "subscribed"}`, account });
    res.json({ success: true, subscribed: subscriptions.has(account) });
  });

  // Meta Send API stand-in (Messenger and Instagram replies, E13-05).
  app.post("/meta/messages", (req, res) => {
    const { recipient, message } = req.body ?? {};
    if (!isNonEmptyString(recipient?.id)) return problem(res, 400, "A recipient id is required.");
    if (!isNonEmptyString(message?.text)) return problem(res, 400, "A message text is required.");
    const id = `m_${randomUUID()}`;
    log({ event: "meta.message_sent", id, recipient: recipient.id });
    res.json({ recipient_id: recipient.id, message_id: id });
  });

  // Payments (E12-10), Lipila's wire format as far as it is known (unverified; see the README).
  // The x-api-key header is accepted and ignored. Amounts are whole kwacha.
  app.post("/api/v1/collections/mobile-money", (req, res) => {
    const { referenceId, amount, accountNumber, currency, narration } = req.body ?? {};
    if (!isNonEmptyString(referenceId)) return problem(res, 400, "referenceId is required.");
    if (payments.has(referenceId)) return problem(res, 400, "referenceId has already been used.");
    if (typeof amount !== "number" || !Number.isInteger(amount) || amount <= 0) {
      return problem(res, 400, "amount must be a whole number of kwacha above zero.");
    }
    if (!isNonEmptyString(accountNumber) || !/^\d{9,15}$/.test(accountNumber)) {
      return problem(res, 400, "accountNumber must be the payer's mobile number.");
    }
    if (currency !== "ZMW") return problem(res, 400, "currency must be ZMW.");
    if (!isNonEmptyString(narration)) return problem(res, 400, "narration is required.");
    const callbackUrl = req.body.callbackUrl ?? req.get("callbackUrl") ?? null;
    const payment = {
      referenceId,
      amount,
      currency,
      accountNumber,
      narration,
      callbackUrl: isNonEmptyString(callbackUrl) ? callbackUrl : null,
      identifier: `LP-${randomUUID().slice(0, 8).toUpperCase()}`,
      status: "Pending",
      message: "Waiting for the payer to approve on their phone.",
    };
    payments.set(referenceId, payment);
    log({ event: "payment.requested", referenceId, amount });
    setTimeout(() => {
      const outcome = paymentOutcome(accountNumber);
      if (outcome === "Pending") return; // never approved: the app abandons it in time
      payment.status = outcome;
      payment.message =
        outcome === "Failed" ? "The payer declined or has too little money." : "Paid.";
      log({ event: "payment.settled", referenceId, status: outcome });
      void postPaymentCallback(payment);
    }, paymentDelayMs);
    res.json(publicPayment(payment));
  });

  app.get("/api/v1/collections/check-status", (req, res) => {
    const referenceId = req.query.referenceId;
    const payment = typeof referenceId === "string" ? payments.get(referenceId) : undefined;
    if (!payment) return problem(res, 404, "Unknown referenceId.");
    res.json(publicPayment(payment));
  });

  app.use((_req, res) => problem(res, 404, "No such endpoint."));

  // Express recognises an error handler by its four parameters, so `_next` must stay.
  /** @type {import("express").ErrorRequestHandler} */
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const onError = (error, _req, res, _next) => {
    if (error && error.type === "entity.parse.failed") {
      return problem(res, 400, "Request body is not valid JSON.");
    }
    log({ event: "error", reason: error instanceof Error ? error.message : String(error) });
    problem(res, 500, "Unexpected error in mock-integrations.");
  };
  app.use(onError);

  return app;
}
