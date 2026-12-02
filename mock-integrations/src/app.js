// Mock integrations service (ticket E9-02). Spec: docs/02-architecture/04-integrations-adapters.md
//
// SMS, email and WhatsApp mirror the BalloAds API: the same paths (/v1/messaging/sms/send,
// /v1/messaging/email/send and /v1/messaging/whatsapp/send, plus the short /sms, /email/send and
// /whatsapp/send aliases), the same request
// bodies, an accepted-and-ignored `x-api-key` header and 400 problem JSON with `detail`. Only the
// base URL differs between INTEGRATION_MODE=mock and live. The success bodies and the receipt
// webhook are our assumption until BalloAds confirms them (open questions in the spec).
import { createHmac, randomUUID } from "node:crypto";

import express from "express";

/** Delay between accepting an SMS and posting its delivery receipt to the app. */
export const RECEIPT_DELAY_MS = 2000;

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
 * @property {(entry: Record<string, unknown>) => void} [log] Defaults to one JSON line on stdout.
 * @property {() => number} [random] Random source in [0, 1), injectable for tests.
 */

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
  } = options;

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

  // Telephony: { to, from } -> a completed call of 1 to 6 minutes.
  app.post("/telephony/call", (req, res) => {
    const { to, from } = req.body ?? {};
    if (!isNonEmptyString(to)) return problem(res, 400, "A number to call is required.");
    const durationSeconds = 60 + Math.floor(random() * 301);
    const callId = `call_${randomUUID()}`;
    log({ event: "telephony.call", callId, to, durationSeconds });
    res.json({
      callId,
      to,
      from: typeof from === "string" ? from : null,
      status: "COMPLETED",
      durationSeconds,
      startedAt: new Date().toISOString(),
    });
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
