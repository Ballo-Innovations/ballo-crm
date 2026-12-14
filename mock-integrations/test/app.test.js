// Tests for the mock-integrations service, written from ticket E9-02 and
// docs/02-architecture/04-integrations-adapters.md. Each test starts the app on an ephemeral
// port and talks to it with fetch, the same way the BalloCRM adapters will.
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { createServer } from "node:http";
import { after, describe, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { RECEIPT_DELAY_MS, createApp, signLipilaCallback } from "../src/app.js";

const servers = [];

after(() => {
  for (const server of servers) server.close();
});

/** Starts a server on an ephemeral port and returns its base URL. */
function listen(server) {
  servers.push(server);
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${server.address().port}`));
  });
}

/** Starts the mock with test defaults (no webhook, quiet log) plus any overrides. */
async function startMock(options = {}) {
  const logs = [];
  const app = createApp({ log: (entry) => logs.push(entry), ...options });
  const url = await listen(createServer(app));
  return { url, logs };
}

/** A stand-in for the app's webhook endpoint that records every request it receives. */
async function startReceiver(status = 204) {
  const received = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      received.push({ path: req.url, headers: req.headers, raw: body, body: JSON.parse(body) });
      res.writeHead(status).end();
    });
  });
  const url = await listen(server);
  return { url, received };
}

async function waitFor(predicate, timeoutMs = 3000) {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) throw new Error("condition not met in time");
    await sleep(10);
  }
}

function post(url, body, headers = {}) {
  return fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

describe("health", () => {
  test("GET /health returns ok", async () => {
    const { url } = await startMock();
    const res = await fetch(`${url}/health`);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { status: "ok", service: "mock-integrations" });
  });
});

describe("POST /sms (BalloAds SMS shape)", () => {
  const sms = { message: "Your quote is ready", recipients: ["0971234567"] };

  test("returns QUEUED with an id and echoes the recipients", async () => {
    const { url } = await startMock();
    const res = await post(`${url}/sms`, sms, { "x-api-key": "ba_test_anything" });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.status, "QUEUED");
    assert.match(body.id, /^sms_[0-9a-f-]{36}$/);
    assert.deepEqual(body.recipients, sms.recipients);
    assert.equal(body.message, sms.message);
  });

  test("the BalloAds path /v1/messaging/sms/send behaves the same", async () => {
    const { url } = await startMock();
    const res = await post(`${url}/v1/messaging/sms/send`, sms);
    assert.equal(res.status, 200);
    assert.equal((await res.json()).status, "QUEUED");
  });

  test("400 problem JSON when there is no recipient, like BalloAds", async () => {
    const { url } = await startMock();
    const res = await post(`${url}/sms`, { message: "hi", recipients: [] });
    assert.equal(res.status, 400);
    assert.match(res.headers.get("content-type"), /application\/problem\+json/);
    const body = await res.json();
    assert.equal(body.status, 400);
    assert.equal(body.detail, "At least one recipient is required.");
  });

  test("400 when the message is missing", async () => {
    const { url } = await startMock();
    const res = await post(`${url}/sms`, { recipients: ["0971234567"] });
    assert.equal(res.status, 400);
    assert.equal((await res.json()).detail, "A message is required.");
  });

  test("400 problem JSON for a body that is not JSON", async () => {
    const { url } = await startMock();
    const res = await post(`${url}/sms`, "{not json");
    assert.equal(res.status, 400);
    assert.equal((await res.json()).detail, "Request body is not valid JSON.");
  });

  test("the default receipt delay is 2 seconds", () => {
    assert.equal(RECEIPT_DELAY_MS, 2000);
  });

  test("posts a signed delivery receipt to the app webhook 2s later", async () => {
    const receiver = await startReceiver();
    const secret = "test-secret";
    const { url } = await startMock({ webhookUrl: receiver.url, webhookSecret: secret });

    const sent = await (await post(`${url}/sms`, sms)).json();

    await sleep(1500);
    assert.equal(receiver.received.length, 0, "no receipt before 2s");

    await waitFor(() => receiver.received.length === 1, 1500);
    const [receipt] = receiver.received;
    assert.equal(receipt.path, "/balloads");
    assert.deepEqual(
      { event: receipt.body.event, id: receipt.body.id, status: receipt.body.status },
      { event: "sms.status", id: sent.id, status: "SENT" },
    );
    assert.deepEqual(receipt.body.recipients, sms.recipients);
    const expected = createHmac("sha256", secret).update(receipt.raw).digest("hex");
    assert.equal(receipt.headers["x-balloads-signature"], `sha256=${expected}`);
  });

  test("a failing webhook callback is logged and does not crash the service", async () => {
    // A port nobody listens on: start a server, note its port, close it.
    const closed = createServer();
    const deadUrl = await listen(closed);
    await new Promise((resolve) => closed.close(resolve));

    const { url, logs } = await startMock({ webhookUrl: deadUrl, receiptDelayMs: 10 });
    assert.equal((await post(`${url}/sms`, sms)).status, 200);
    await waitFor(() => logs.some((entry) => entry.event === "sms.receipt_failed"));

    const health = await fetch(`${url}/health`);
    assert.equal(health.status, 200);
  });

  test("a webhook that answers with an error is logged as failed", async () => {
    const receiver = await startReceiver(500);
    const { url, logs } = await startMock({ webhookUrl: receiver.url, receiptDelayMs: 10 });
    await post(`${url}/sms`, sms);
    await waitFor(() => logs.some((entry) => entry.event === "sms.receipt_failed"));
    assert.equal((await fetch(`${url}/health`)).status, 200);
  });
});

describe("POST /telephony/call", () => {
  test("returns a callId and a duration between 1 and 6 minutes", async () => {
    const { url } = await startMock();
    for (let i = 0; i < 20; i += 1) {
      const res = await post(`${url}/telephony/call`, { to: "0971234567", from: "0211234567" });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.match(body.callId, /^call_[0-9a-f-]{36}$/);
      assert.equal(Number.isInteger(body.durationSeconds), true);
      assert.ok(body.durationSeconds >= 60 && body.durationSeconds <= 360, body.durationSeconds);
      assert.equal(body.to, "0971234567");
    }
  });

  test("the duration bounds are exactly 60 and 360 seconds", async () => {
    const low = await startMock({ random: () => 0 });
    const high = await startMock({ random: () => 0.999999 });
    const call = { to: "0971234567", from: "0211234567" };
    assert.equal(
      (await (await post(`${low.url}/telephony/call`, call)).json()).durationSeconds,
      60,
    );
    assert.equal(
      (await (await post(`${high.url}/telephony/call`, call)).json()).durationSeconds,
      360,
    );
  });

  test("400 without a number to call", async () => {
    const { url } = await startMock();
    const res = await post(`${url}/telephony/call`, { from: "0211234567" });
    assert.equal(res.status, 400);
    assert.equal((await res.json()).detail, "A number to call is required.");
  });
});

describe("telephony outcomes (E14-11)", () => {
  test("an ordinary number is answered; 01, 02 and 03 are not answered, busy and voicemail", async () => {
    const { url } = await startMock();
    const outcomeOf = async (to, extra = {}) =>
      (await post(`${url}/telephony/call`, { to, from: "0211234567", ...extra })).json();
    assert.equal((await outcomeOf("+260971234567")).outcome, "ANSWERED");
    const missed = await outcomeOf("+260971234501");
    assert.deepEqual(
      [missed.outcome, missed.durationSeconds, missed.voicemailLeft],
      ["NO_ANSWER", 0, false],
    );
    assert.equal((await outcomeOf("+260971234502")).outcome, "BUSY");
    const voicemail = await outcomeOf("+260971234503", { voicemail: "Please call me back." });
    assert.deepEqual([voicemail.outcome, voicemail.voicemailLeft], ["VOICEMAIL", true]);
  });

  test("a call can be read back by its id; an unknown id is 404", async () => {
    const { url } = await startMock();
    const placed = await (
      await post(`${url}/telephony/call`, { to: "+260971234567", from: "0211234567" })
    ).json();
    const read = await (await fetch(`${url}/telephony/calls/${placed.callId}`)).json();
    assert.deepEqual(read, placed);
    assert.equal((await fetch(`${url}/telephony/calls/nope`)).status, 404);
  });
});

describe("POST /erp/orders", () => {
  const order = {
    externalRef: "deal_123",
    accountName: "Zambeef",
    lineItems: [
      {
        productCode: "FIBRE-100",
        description: "Fibre 100 Mbps",
        quantity: 2,
        unitPriceNgwee: 150000,
      },
      { productCode: "SIP-10", description: "SIP trunk", quantity: 1, unitPriceNgwee: 80000 },
    ],
  };

  test("returns ERP-xxxx and echoes the line items", async () => {
    const { url } = await startMock();
    const res = await post(`${url}/erp/orders`, order);
    assert.equal(res.status, 201);
    const body = await res.json();
    assert.match(body.erpOrderId, /^ERP-\d{4}$/);
    assert.deepEqual(body.lineItems, order.lineItems);
    assert.equal(body.externalRef, order.externalRef);
  });

  test("each order gets its own id", async () => {
    const { url } = await startMock();
    const a = await (await post(`${url}/erp/orders`, order)).json();
    const b = await (await post(`${url}/erp/orders`, order)).json();
    assert.notEqual(a.erpOrderId, b.erpOrderId);
  });

  test("400 without line items", async () => {
    const { url } = await startMock();
    const res = await post(`${url}/erp/orders`, { externalRef: "deal_1", lineItems: [] });
    assert.equal(res.status, 400);
    assert.equal((await res.json()).detail, "At least one line item is required.");
  });
});

describe("eSPF accounts", () => {
  const account = {
    externalRef: "acc_1",
    name: "Zambeef",
    sector: "Agriculture",
    services: ["FIBRE"],
  };

  test("POST returns ESPF-xxxx and a status", async () => {
    const { url } = await startMock();
    const res = await post(`${url}/espf/accounts`, account);
    assert.equal(res.status, 201);
    const body = await res.json();
    assert.match(body.espfId, /^ESPF-\d{4}$/);
    assert.equal(body.status, "ACTIVE");
    assert.equal(body.externalRef, account.externalRef);
  });

  test("syncing the same externalRef again returns the same ESPF id", async () => {
    const { url } = await startMock();
    const first = await (await post(`${url}/espf/accounts`, account)).json();
    const res = await post(`${url}/espf/accounts`, { ...account, name: "Zambeef Plc" });
    assert.equal(res.status, 200);
    const again = await res.json();
    assert.equal(again.espfId, first.espfId);
    assert.equal(again.name, "Zambeef Plc");
  });

  test("GET /espf/accounts/:id returns the id and a status cycling ACTIVE/SUSPENDED", async () => {
    const { url } = await startMock();
    const { espfId } = await (await post(`${url}/espf/accounts`, account)).json();
    const statuses = [];
    for (let i = 0; i < 3; i += 1) {
      const res = await fetch(`${url}/espf/accounts/${espfId}`);
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.espfId, espfId);
      statuses.push(body.status);
    }
    assert.deepEqual(statuses, ["ACTIVE", "SUSPENDED", "ACTIVE"]);
  });

  test("GET /espf/accounts lists synced accounts with their status", async () => {
    const { url } = await startMock();
    const { espfId } = await (await post(`${url}/espf/accounts`, account)).json();
    const res = await fetch(`${url}/espf/accounts`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.deepEqual(
      body.accounts.map((a) => ({ espfId: a.espfId, status: a.status })),
      [{ espfId, status: "ACTIVE" }],
    );
  });

  test("GET for an unknown id is 404", async () => {
    const { url } = await startMock();
    const res = await fetch(`${url}/espf/accounts/ESPF-9999`);
    assert.equal(res.status, 404);
  });

  test("400 without externalRef or name", async () => {
    const { url } = await startMock();
    const res = await post(`${url}/espf/accounts`, { sector: "Mining" });
    assert.equal(res.status, 400);
    assert.equal((await res.json()).detail, "externalRef and name are required.");
  });
});

describe("POST /email/send (BalloAds email shape)", () => {
  const email = {
    recipients: ["buyer@example.com"],
    subject: "Your proposal",
    htmlBody: "<p>Hello</p>",
    variables: { firstName: "Mwila" },
  };

  test("returns a messageId and logs the email", async () => {
    const { url, logs } = await startMock();
    const res = await post(`${url}/email/send`, email);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.match(body.messageId, /^email_[0-9a-f-]{36}$/);
    assert.equal(body.status, "QUEUED");
    assert.deepEqual(body.recipients, email.recipients);
    assert.ok(logs.some((e) => e.event === "email.sent" && e.messageId === body.messageId));
  });

  test("the BalloAds path /v1/messaging/email/send behaves the same", async () => {
    const { url } = await startMock();
    for (const content of [{ templateId: "tpl_1" }, { message: "plain" }, { htmlBody: "<p/>" }]) {
      const res = await post(`${url}/v1/messaging/email/send`, {
        recipients: ["a@example.com"],
        ...content,
      });
      assert.equal(res.status, 200);
      assert.ok((await res.json()).messageId);
    }
  });

  test("400 without a recipient", async () => {
    const { url } = await startMock();
    const res = await post(`${url}/email/send`, { htmlBody: "<p/>" });
    assert.equal(res.status, 400);
    assert.equal((await res.json()).detail, "At least one recipient is required.");
  });

  test("400 without templateId, htmlBody or message", async () => {
    const { url } = await startMock();
    const res = await post(`${url}/email/send`, { recipients: ["a@example.com"] });
    assert.equal(res.status, 400);
    assert.equal((await res.json()).detail, "One of templateId, htmlBody or message is required.");
  });
});

describe("POST /whatsapp/send (BalloAds WhatsApp shape)", () => {
  const wa = {
    message: "Your DC tour is on Thursday.",
    subject: "DC tour",
    recipients: ["+260971234567"],
  };

  test("queues the message with a wa_ id on both paths", async () => {
    const { url, logs } = await startMock();
    for (const path of ["/whatsapp/send", "/v1/messaging/whatsapp/send"]) {
      const res = await post(`${url}${path}`, wa);
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.match(body.id, /^wa_[0-9a-f-]{36}$/);
      assert.equal(body.status, "QUEUED");
      assert.equal(body.subject, "DC tour");
      assert.ok(logs.some((e) => e.event === "whatsapp.queued" && e.id === body.id));
    }
  });

  test("400 without a message or a recipient", async () => {
    const { url } = await startMock();
    const noMessage = await post(`${url}/whatsapp/send`, { ...wa, message: " " });
    assert.equal(noMessage.status, 400);
    assert.equal((await noMessage.json()).detail, "A message is required.");
    const noRecipient = await post(`${url}/whatsapp/send`, { ...wa, recipients: [] });
    assert.equal(noRecipient.status, 400);
    assert.equal((await noRecipient.json()).detail, "At least one recipient is required.");
  });

  test("posts a signed whatsapp.status receipt, and no reply unless asked", async () => {
    const receiver = await startReceiver();
    const secret = "test-secret";
    const { url } = await startMock({
      webhookUrl: receiver.url,
      webhookSecret: secret,
      receiptDelayMs: 10,
    });
    const sent = await (await post(`${url}/whatsapp/send`, wa)).json();
    await waitFor(() => receiver.received.length === 1);
    const receipt = receiver.received[0];
    assert.equal(receipt.path, "/balloads");
    assert.equal(receipt.body.event, "whatsapp.status");
    assert.equal(receipt.body.id, sent.id);
    assert.equal(receipt.body.status, "SENT");
    const expected = createHmac("sha256", secret).update(receipt.raw).digest("hex");
    assert.equal(receipt.headers["x-balloads-signature"], `sha256=${expected}`);
    await sleep(60);
    assert.equal(receiver.received.length, 1);
  });

  test("with autoReplyMs the recipient replies after the receipt", async () => {
    const receiver = await startReceiver();
    const { url } = await startMock({
      webhookUrl: receiver.url,
      receiptDelayMs: 10,
      autoReplyMs: 10,
    });
    const sent = await (await post(`${url}/whatsapp/send`, wa)).json();
    await waitFor(() => receiver.received.length === 2);
    const reply = receiver.received[1].body;
    assert.equal(reply.event, "whatsapp.reply");
    assert.equal(reply.from, wa.recipients[0]);
    assert.equal(reply.inReplyTo, sent.id);
    assert.ok(reply.message.length > 0);
  });

  test("a failing receipt is logged as whatsapp.receipt_failed", async () => {
    const receiver = await startReceiver(500);
    const { url, logs } = await startMock({ webhookUrl: receiver.url, receiptDelayMs: 10 });
    await post(`${url}/whatsapp/send`, wa);
    await waitFor(() => logs.some((entry) => entry.event === "whatsapp.receipt_failed"));
  });
});

// E12-10: Lipila mobile money as far as its wire format is known (unverified third-party
// clients; see the README). The payer approves asynchronously; the mock settles after a delay.
describe("POST /api/v1/collections/mobile-money (Lipila shape)", () => {
  const SECRET = Buffer.from("lipila-mock-secret").toString("base64");
  const pay = (over = {}) => ({
    referenceId: `ref-${randomTag()}`,
    amount: 450,
    narration: "BalloCRM Starter",
    accountNumber: "260971234567",
    currency: "ZMW",
    ...over,
  });

  test("answers Pending, then the status check and a signed callback say Successful", async () => {
    const receiver = await startReceiver(200);
    const { url } = await startMock({ paymentDelayMs: 20, lipilaWebhookSecret: SECRET });
    const body = pay({ callbackUrl: `${receiver.url}/api/v1/webhooks/lipila?org=acme` });
    const res = await post(`${url}/api/v1/collections/mobile-money`, body, {
      "x-api-key": "lsk_anything",
    });
    assert.equal(res.status, 200);
    const first = await res.json();
    assert.equal(first.status, "Pending");
    assert.equal(first.referenceId, body.referenceId);
    assert.ok(first.identifier);

    await waitFor(() => receiver.received.length === 1);
    const [callback] = receiver.received;
    assert.equal(callback.path, "/api/v1/webhooks/lipila?org=acme");
    assert.equal(callback.body.status, "Successful");
    assert.equal(callback.body.referenceId, body.referenceId);
    const { "webhook-id": id, "webhook-timestamp": ts } = callback.headers;
    assert.equal(
      callback.headers["webhook-signature"],
      signLipilaCallback(id, ts, callback.raw, SECRET),
    );

    const status = await fetch(
      `${url}/api/v1/collections/check-status?referenceId=${encodeURIComponent(body.referenceId)}`,
    );
    assert.equal(status.status, 200);
    assert.equal((await status.json()).status, "Successful");
  });

  test("takes callbackUrl from the header too, and sends it to APP_WEBHOOK_URL when set", async () => {
    const receiver = await startReceiver(200);
    const { url } = await startMock({ paymentDelayMs: 10, webhookUrl: `${receiver.url}/hooks` });
    await post(`${url}/api/v1/collections/mobile-money`, pay(), {
      callbackUrl: "http://unreachable.test/api/v1/webhooks/lipila?org=kafue",
    });
    await waitFor(() => receiver.received.length === 1);
    assert.equal(receiver.received[0].path, "/hooks/lipila?org=kafue");
    assert.equal(receiver.received[0].headers["webhook-signature"], undefined);
  });

  test("the sandbox numbers fail or stay pending", async () => {
    const { url } = await startMock({ paymentDelayMs: 10 });
    const failed = pay({ accountNumber: "260977000002" });
    const pending = pay({ accountNumber: "260977000003" });
    await post(`${url}/api/v1/collections/mobile-money`, failed);
    await post(`${url}/api/v1/collections/mobile-money`, pending);
    await sleep(60);
    const check = async (ref) =>
      (await (await fetch(`${url}/api/v1/collections/check-status?referenceId=${ref}`)).json())
        .status;
    assert.equal(await check(failed.referenceId), "Failed");
    assert.equal(await check(pending.referenceId), "Pending");
  });

  test("400 for a missing reference, a fraction of a kwacha, a bad number or a reused reference", async () => {
    const { url } = await startMock({ paymentDelayMs: 10 });
    const path = `${url}/api/v1/collections/mobile-money`;
    assert.equal((await post(path, pay({ referenceId: "" }))).status, 400);
    assert.equal((await post(path, pay({ amount: 4.5 }))).status, 400);
    assert.equal((await post(path, pay({ accountNumber: "call me" }))).status, 400);
    assert.equal((await post(path, pay({ currency: "USD" }))).status, 400);
    const once = pay();
    assert.equal((await post(path, once)).status, 200);
    assert.equal((await post(path, once)).status, 400);
  });

  test("404 for the status of an unknown reference", async () => {
    const { url } = await startMock();
    const res = await fetch(`${url}/api/v1/collections/check-status?referenceId=nope`);
    assert.equal(res.status, 404);
  });
});

let tagCounter = 0;
function randomTag() {
  tagCounter += 1;
  return `${Date.now().toString(36)}${tagCounter}`;
}

describe("unknown routes", () => {
  test("404 problem JSON", async () => {
    const { url } = await startMock();
    const res = await fetch(`${url}/nope`);
    assert.equal(res.status, 404);
    assert.equal((await res.json()).status, 404);
  });
});

// E13-05: lead source feeds, the platform apps' OAuth stand-in and the Meta Send API.
const postJson = (url, body) =>
  fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

describe("lead source feeds", () => {
  test("serves a source's fixtures and 404s an unknown key", async () => {
    const { url } = await startMock();
    const res = await fetch(`${url}/leadgen/feeds/whatsapp`);
    assert.equal(res.status, 200);
    const feed = await res.json();
    assert.equal(feed.source, "whatsapp");
    assert.ok(feed.fixtures && typeof feed.fixtures === "object");
    assert.equal((await fetch(`${url}/leadgen/feeds/no-such-source`)).status, 404);
    assert.equal((await fetch(`${url}/leadgen/feeds/..%2Fsrc`)).status, 404);
  });
});

describe("mock OAuth", () => {
  test("a code grants fresh accounts of every kind; the same code answers the same", async () => {
    const { url } = await startMock();
    const first = await (await postJson(`${url}/oauth/meta/token`, { code: "mock_a" })).json();
    assert.deepEqual(
      first.accounts.map((a) => a.provider),
      ["FACEBOOK", "INSTAGRAM", "WHATSAPP"],
    );
    assert.ok(first.expires_in > 0);
    const again = await (await postJson(`${url}/oauth/meta/token`, { code: "mock_a" })).json();
    assert.deepEqual(again.accounts, first.accounts);
    const other = await (await postJson(`${url}/oauth/meta/token`, { code: "mock_b" })).json();
    assert.notEqual(other.accounts[0].id, first.accounts[0].id);
  });

  test("a refresh token gives a new access token once", async () => {
    const { url } = await startMock();
    const grant = await (await postJson(`${url}/oauth/linkedin/token`, { code: "mock_c" })).json();
    const res = await postJson(`${url}/oauth/linkedin/token`, {
      refresh_token: grant.refresh_token,
    });
    assert.equal(res.status, 200);
    assert.notEqual((await res.json()).access_token, grant.access_token);
    const reused = await postJson(`${url}/oauth/linkedin/token`, {
      refresh_token: grant.refresh_token,
    });
    assert.equal(reused.status, 400);
  });

  test("subscribe, unsubscribe and revoke answer; an unknown provider is 404", async () => {
    const { url } = await startMock();
    const sub = await postJson(`${url}/oauth/meta/subscriptions`, {
      account: "p1",
      action: "subscribe",
    });
    assert.equal((await sub.json()).subscribed, true);
    const unsub = await postJson(`${url}/oauth/meta/subscriptions`, {
      account: "p1",
      action: "unsubscribe",
    });
    assert.equal((await unsub.json()).subscribed, false);
    assert.equal(
      (await (await postJson(`${url}/oauth/meta/revoke`, { account: "p1" })).json()).revoked,
      true,
    );
    assert.equal((await postJson(`${url}/oauth/nope/token`, { code: "x" })).status, 404);
  });
});

describe("Meta Send API", () => {
  test("a reply gets a message id; a missing recipient is 400", async () => {
    const { url } = await startMock();
    const ok = await postJson(`${url}/meta/messages`, {
      recipient: { id: "psid1" },
      message: { text: "Hi" },
    });
    assert.equal(ok.status, 200);
    assert.match((await ok.json()).message_id, /^m_/);
    assert.equal((await postJson(`${url}/meta/messages`, { message: { text: "Hi" } })).status, 400);
  });
});

describe("POST /chat/messages (E18-06)", () => {
  test("answers with a message id and logs the channel, not the text", async () => {
    const { url, logs } = await startMock();
    const res = await post(`${url}/chat/messages`, {
      channel: "#sales",
      text: "Deal won: Racks at Kafue Retail.",
      url: "https://crm.example/pipeline?open=d1",
    });
    assert.equal(res.status, 201);
    const body = await res.json();
    assert.match(body.messageId, /^CHAT-/);
    assert.equal(body.channel, "#sales");
    assert.equal(logs.at(-1).event, "chat.message");
    assert.equal(JSON.stringify(logs).includes("Deal won"), false);
  });

  test("400 without a text", async () => {
    const { url } = await startMock();
    const res = await post(`${url}/chat/messages`, { channel: "#sales" });
    assert.equal(res.status, 400);
    assert.equal((await res.json()).detail, "A message text is required.");
  });
});

describe("accounting (E18-06)", () => {
  const invoice = {
    externalRef: "contract:c1",
    customerRef: "CUS-1",
    title: "Managed WAN",
    lines: [{ description: "Managed WAN", quantity: 1, unitPrice: 1200000 }],
    total: 1200000,
  };

  test("a customer gets a reference, and the same externalRef gets the same one", async () => {
    const { url } = await startMock();
    const a = await post(`${url}/accounting/customers`, {
      externalRef: "acc1",
      name: "Kafue Retail",
    });
    assert.equal(a.status, 201);
    const first = await a.json();
    assert.match(first.customerRef, /^CUS-/);
    const again = await (
      await post(`${url}/accounting/customers`, { externalRef: "acc1", name: "Kafue Retail" })
    ).json();
    assert.equal(again.customerRef, first.customerRef);
    const other = await (
      await post(`${url}/accounting/customers`, { externalRef: "acc2", name: "Luapula Foods" })
    ).json();
    assert.notEqual(other.customerRef, first.customerRef);
  });

  test("an invoice draft gets a reference, once per externalRef", async () => {
    const { url } = await startMock();
    const res = await post(`${url}/accounting/invoices`, invoice);
    assert.equal(res.status, 201);
    const first = await res.json();
    assert.match(first.invoiceRef, /^INV-/);
    assert.equal(first.status, "DRAFT");
    const again = await (await post(`${url}/accounting/invoices`, invoice)).json();
    assert.equal(again.invoiceRef, first.invoiceRef);
  });

  test("400 without a customer name, a customer reference or lines", async () => {
    const { url } = await startMock();
    assert.equal((await post(`${url}/accounting/customers`, { externalRef: "x" })).status, 400);
    assert.equal(
      (await post(`${url}/accounting/invoices`, { ...invoice, customerRef: "" })).status,
      400,
    );
    assert.equal((await post(`${url}/accounting/invoices`, { ...invoice, lines: [] })).status, 400);
  });
});
