import { describe, expect, it } from "vitest";

import { getAdapter, type RegistryConfig } from "../registry";
import type { HttpClient, HttpRequest, IntegrationLogEntry } from "../types";
import { WebhookChatAdapter, webhookBody } from "./chat-webhook";

// E18-06: the two new adapters in the registry: what they send, what they log, and that a
// secret (the webhook address, the API key) is never in a log row.

const config = (mode: "mock" | "live"): RegistryConfig => ({
  mode,
  integrationsUrl: "http://mock-integrations:4100",
  balloads: { appEnv: "local" },
});

function harness(answer: (req: HttpRequest) => { status: number; body: unknown }) {
  const calls: HttpRequest[] = [];
  const logs: IntegrationLogEntry[] = [];
  const http: HttpClient = async (req) => {
    calls.push(req);
    return answer(req);
  };
  const log = async (entry: IntegrationLogEntry) => {
    logs.push(entry);
    return { id: `log${logs.length}` };
  };
  return { calls, logs, http, log, now: () => 1_000 };
}

const SECRET_URL = "https://hooks.chat.example/services/T1/B2/s3cr3t-token";
const message = {
  channel: "#sales",
  text: "Deal won: Racks at Kafue Retail, K5,000.",
  url: "https://crm.example/pipeline?open=d1",
  webhookUrl: SECRET_URL,
};

describe("chat adapter, mock mode", () => {
  it("posts the channel, text and link to the mock, never the webhook address", async () => {
    const h = harness(() => ({ status: 201, body: { messageId: "CHAT-1" } }));
    const res = await getAdapter("chat", { ...h, config: config("mock") }).send(message);
    expect(res).toEqual({ ok: true, data: { messageId: "CHAT-1" }, logId: "log1" });
    expect(h.calls[0]).toMatchObject({
      method: "POST",
      url: "http://mock-integrations:4100/chat/messages",
      body: { channel: "#sales", text: message.text, url: message.url },
    });
    expect(JSON.stringify(h.calls[0])).not.toContain("s3cr3t");
    expect(h.logs[0]).toMatchObject({ adapter: "CHAT", direction: "OUT", status: "OK" });
    expect(JSON.stringify(h.logs)).not.toContain("s3cr3t");
  });

  it("a failure is a logged FAILED result, not a throw", async () => {
    const h = harness(() => ({ status: 500, body: { detail: "The chat is down." } }));
    const res = await getAdapter("chat", { ...h, config: config("mock") }).send(message);
    expect(res).toMatchObject({ ok: false, error: { code: "HTTP", message: "The chat is down." } });
    expect(h.logs[0]).toMatchObject({ adapter: "CHAT", status: "FAILED" });
  });
});

describe("chat adapter, live mode: the organisation's incoming webhook", () => {
  const ok = async () => null;

  it("posts one text with the link under it to the saved address", async () => {
    const h = harness(() => ({ status: 200, body: "ok" }));
    const adapter = new WebhookChatAdapter({ http: h.http, checkAddress: ok });
    const res = await adapter.send(message);
    expect(res.messageId).toMatch(/^sent-/);
    expect(h.calls[0]).toMatchObject({
      method: "POST",
      url: SECRET_URL,
      body: { text: `${message.text}\n${message.url}` },
    });
    expect(webhookBody(message)).toEqual({ text: `${message.text}\n${message.url}` });
  });

  it("refuses when no address is saved, when it is not an address, or when it is private", async () => {
    const h = harness(() => ({ status: 200, body: "ok" }));
    const adapter = new WebhookChatAdapter({ http: h.http, checkAddress: ok });
    await expect(adapter.send({ ...message, webhookUrl: undefined })).rejects.toThrow(
      /No chat webhook address/,
    );
    await expect(adapter.send({ ...message, webhookUrl: "nope" })).rejects.toThrow(
      /not a valid address/,
    );
    const guarded = new WebhookChatAdapter({
      http: h.http,
      checkAddress: async () => "The address resolves to a private network.",
    });
    await expect(guarded.send(message)).rejects.toThrow(/private network/);
    expect(h.calls).toHaveLength(0);
  });

  it("the default check refuses a local address without calling it", async () => {
    const h = harness(() => ({ status: 200, body: "ok" }));
    const adapter = new WebhookChatAdapter({ http: h.http });
    await expect(
      adapter.send({ ...message, webhookUrl: "https://127.0.0.1/hook" }),
    ).rejects.toThrow(/not a public/);
    expect(h.calls).toHaveLength(0);
  });

  it("through the registry: the provider is the webhook and the log never holds the address", async () => {
    const h = harness(() => ({ status: 404, body: { message: "no such hook" } }));
    const adapter = getAdapter("chat", { ...h, config: config("live") });
    expect(adapter.provider).toBe("webhook");
    const res = await adapter.send({ ...message, webhookUrl: undefined });
    expect(res).toMatchObject({ ok: false, error: { code: "CONFIG" } });
    expect(h.logs[0]).toMatchObject({ adapter: "CHAT", status: "FAILED" });
    expect(JSON.stringify(h.logs)).not.toContain("s3cr3t");
  });
});

describe("accounting adapter", () => {
  const customer = { externalRef: "acc1", name: "Kafue Retail", apiKey: "k3y-s3cr3t-value" };
  const invoice = {
    externalRef: "contract:c1",
    customerRef: "CUS-1",
    title: "Managed WAN",
    currency: "ZMW",
    lines: [{ description: "Managed WAN", quantity: 1, unitPrice: 12_000_00 }],
    total: 12_000_00,
    apiKey: "k3y-s3cr3t-value",
  };

  it("pushes the customer, then the invoice draft, and returns their references", async () => {
    const h = harness((req) =>
      req.url.endsWith("/accounting/customers")
        ? { status: 201, body: { customerRef: "CUS-1" } }
        : { status: 201, body: { invoiceRef: "INV-9" } },
    );
    const adapter = getAdapter("accounting", { ...h, config: config("mock") });
    expect(await adapter.pushCustomer(customer)).toMatchObject({
      ok: true,
      data: { customerRef: "CUS-1" },
    });
    expect(await adapter.draftInvoice(invoice)).toMatchObject({
      ok: true,
      data: { invoiceRef: "INV-9" },
    });
    expect(h.calls.map((c) => c.url)).toEqual([
      "http://mock-integrations:4100/accounting/customers",
      "http://mock-integrations:4100/accounting/invoices",
    ]);
    expect(h.calls[1]!.body).toMatchObject({ externalRef: "contract:c1", total: 12_000_00 });
    expect(h.logs.map((l) => [l.adapter, l.status, l.payload.op])).toEqual([
      ["ACCOUNTING", "OK", "pushCustomer"],
      ["ACCOUNTING", "OK", "draftInvoice"],
    ]);
  });

  it("the API key is in neither the log nor the mock's request", async () => {
    const h = harness(() => ({ status: 201, body: { customerRef: "CUS-1", invoiceRef: "INV-1" } }));
    const adapter = getAdapter("accounting", { ...h, config: config("mock") });
    await adapter.pushCustomer(customer);
    await adapter.draftInvoice(invoice);
    expect(JSON.stringify(h.logs)).not.toContain("s3cr3t");
    expect(JSON.stringify(h.calls)).not.toContain("s3cr3t");
  });

  it("an answer without a reference is a failure, logged", async () => {
    const h = harness(() => ({ status: 201, body: {} }));
    const res = await getAdapter("accounting", { ...h, config: config("mock") }).draftInvoice(
      invoice,
    );
    expect(res.ok).toBe(false);
    expect(h.logs[0]).toMatchObject({ adapter: "ACCOUNTING", status: "FAILED" });
  });
});
