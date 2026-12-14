import { afterEach, describe, expect, it, vi } from "vitest";

import { BalloAdsEmailAdapter, BalloAdsSmsAdapter } from "./adapters/balloads";
import {
  MockEmailAdapter,
  MockErpAdapter,
  MockEspfAdapter,
  MockSmsAdapter,
  MockTelephonyAdapter,
} from "./adapters/mock";
import { getAdapter, providerFor, type RegistryConfig } from "./registry";
import { IntegrationError } from "./service";
import {
  ADAPTER_NAMES,
  type HttpClient,
  type HttpRequest,
  type HttpResponse,
  type IntegrationLogEntry,
  type IntegrationMode,
} from "./types";

// E9-01: getAdapter per INTEGRATION_MODE, every call logged, failures never throw.

const MOCK_URL = "http://mock-integrations:4100";

function config(mode: IntegrationMode): RegistryConfig {
  return {
    mode,
    integrationsUrl: MOCK_URL,
    balloads: {
      appEnv: "dev",
      apiUrl: "https://app-api-dev.balloads.com",
      apiKey: "ba_test_x",
      webhookSecret: "s",
    },
  };
}

function harness(respond: (req: HttpRequest) => HttpResponse | Promise<HttpResponse>) {
  const requests: HttpRequest[] = [];
  const logs: IntegrationLogEntry[] = [];
  const http: HttpClient = async (req) => {
    requests.push(req);
    return respond(req);
  };
  const log = async (entry: IntegrationLogEntry) => {
    logs.push(entry);
    return { id: `log-${logs.length}` };
  };
  return { requests, logs, http, log, now: () => 1000 };
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("providerFor", () => {
  // E9-10 added WhatsApp to the BalloAds channels (docs/02-architecture/04-integrations-adapters.md).
  it("uses BalloAds only for SMS, email and WhatsApp in live mode", () => {
    expect(ADAPTER_NAMES.map((n) => providerFor(n, "live"))).toEqual([
      "balloads",
      "mock",
      "mock",
      "mock",
      "balloads",
      "balloads",
    ]);
    expect(ADAPTER_NAMES.every((n) => providerFor(n, "mock") === "mock")).toBe(true);
  });
});

describe("getAdapter", () => {
  it("returns the mock adapters in mock mode", () => {
    const h = harness(() => ({ status: 200, body: {} }));
    const deps = { config: config("mock"), http: h.http, log: h.log };
    expect(getAdapter("sms", deps).impl).toBeInstanceOf(MockSmsAdapter);
    expect(getAdapter("telephony", deps).impl).toBeInstanceOf(MockTelephonyAdapter);
    expect(getAdapter("erp", deps).impl).toBeInstanceOf(MockErpAdapter);
    expect(getAdapter("espf", deps).impl).toBeInstanceOf(MockEspfAdapter);
    expect(getAdapter("email", deps).impl).toBeInstanceOf(MockEmailAdapter);
    expect(getAdapter("sms", deps).provider).toBe("mock");
  });

  it("returns the BalloAds adapters for SMS and email in live mode, the mock for the rest", () => {
    const h = harness(() => ({ status: 200, body: {} }));
    const deps = { config: config("live"), http: h.http, log: h.log };
    expect(getAdapter("sms", deps).impl).toBeInstanceOf(BalloAdsSmsAdapter);
    expect(getAdapter("email", deps).impl).toBeInstanceOf(BalloAdsEmailAdapter);
    expect(getAdapter("sms", deps).provider).toBe("balloads");
    expect(getAdapter("telephony", deps).impl).toBeInstanceOf(MockTelephonyAdapter);
    expect(getAdapter("erp", deps).impl).toBeInstanceOf(MockErpAdapter);
    expect(getAdapter("espf", deps).impl).toBeInstanceOf(MockEspfAdapter);
  });
});

describe("mock adapters through the registry", () => {
  it("sends an SMS in the BalloAds shape and logs it OK", async () => {
    const h = harness(() => ({ status: 200, body: { id: "sms-1", status: "QUEUED" } }));
    const sms = getAdapter("sms", { config: config("mock"), http: h.http, log: h.log, now: h.now });

    const res = await sms.send("+260971234567", "Hello");

    expect(res).toEqual({ ok: true, data: { id: "sms-1", status: "QUEUED" }, logId: "log-1" });
    expect(h.requests[0]).toMatchObject({
      method: "POST",
      url: `${MOCK_URL}/sms`,
      body: { message: "Hello", recipients: ["260971234567"] },
    });
    expect(h.logs).toEqual([
      {
        adapter: "SMS",
        direction: "OUT",
        status: "OK",
        payload: {
          op: "send",
          provider: "mock",
          request: { to: "+260971234567", body: "Hello" },
          response: { id: "sms-1", status: "QUEUED" },
          messageId: "sms-1",
          durationMs: 0,
        },
      },
    ]);
  });

  it("places a call", async () => {
    const h = harness(() => ({
      status: 200,
      // The mock-integrations response (E9-02).
      body: {
        callId: "c-1",
        to: "+260971234567",
        from: "+260211000000",
        status: "COMPLETED",
        durationSeconds: 120,
        startedAt: "2026-11-30T08:00:00.000Z",
      },
    }));
    const tel = getAdapter("telephony", { config: config("mock"), http: h.http, log: h.log });
    expect(await tel.call("+260971234567", "+260211000000")).toMatchObject({
      ok: true,
      data: { callId: "c-1", durationSeconds: 120 },
    });
    expect(h.requests[0]).toMatchObject({
      url: `${MOCK_URL}/telephony/call`,
      body: { to: "+260971234567", from: "+260211000000" },
    });
    expect(h.logs[0]).toMatchObject({ adapter: "TELEPHONY", direction: "OUT", status: "OK" });
  });

  it("pushes an ERP order", async () => {
    const h = harness(() => ({ status: 201, body: { erpOrderId: "ERP-0001" } }));
    const erp = getAdapter("erp", { config: config("mock"), http: h.http, log: h.log });
    const order = {
      externalRef: "opp1",
      accountRef: "acc1",
      accountName: "Kafue Foods",
      lineItems: [{ productCode: "COLO", name: "Colocation", quantity: 2, unitPrice: 500 }],
      total: 1000,
    };
    expect(await erp.pushOrder(order)).toMatchObject({
      ok: true,
      data: { erpOrderId: "ERP-0001" },
    });
    expect(h.requests[0]).toMatchObject({ url: `${MOCK_URL}/erp/orders`, body: order });
    expect(h.logs[0]).toMatchObject({ adapter: "ERP", status: "OK" });
  });

  it("syncs an eSPF account and pulls its status", async () => {
    const h = harness((req) =>
      req.method === "POST"
        ? { status: 200, body: { espfId: "ESPF-0042" } }
        : { status: 200, body: { id: "ESPF-0042", status: "suspended" } },
    );
    const espf = getAdapter("espf", { config: config("mock"), http: h.http, log: h.log });
    const acc = {
      externalRef: "acc1",
      name: "Kafue Foods",
      sector: "RETAIL" as const,
      services: ["COLO"],
    };

    expect(await espf.syncAccount(acc)).toMatchObject({ ok: true, data: { espfId: "ESPF-0042" } });
    expect(await espf.pullStatus("ESPF-0042")).toMatchObject({
      ok: true,
      data: { espfId: "ESPF-0042", status: "SUSPENDED" },
    });
    expect(h.requests.map((r) => `${r.method} ${r.url}`)).toEqual([
      `POST ${MOCK_URL}/espf/accounts`,
      `GET ${MOCK_URL}/espf/accounts/ESPF-0042`,
    ]);
    expect(h.logs.map((l) => [l.adapter, l.payload.op, l.status])).toEqual([
      ["ESPF", "syncAccount", "OK"],
      ["ESPF", "pullStatus", "OK"],
    ]);
  });

  it("sends an email in the BalloAds shape", async () => {
    const h = harness(() => ({ status: 200, body: { messageId: "em-1" } }));
    const email = getAdapter("email", { config: config("mock"), http: h.http, log: h.log });
    const res = await email.send({ to: "ruth@kafue.zm", subject: "Hi", html: "<p>Hi</p>" });
    expect(res).toMatchObject({ ok: true, data: { messageId: "em-1" } });
    expect(h.requests[0]).toMatchObject({
      url: `${MOCK_URL}/email/send`,
      body: { recipients: ["ruth@kafue.zm"], subject: "Hi", htmlBody: "<p>Hi</p>" },
    });
    expect(h.logs[0]).toMatchObject({
      adapter: "EMAIL",
      status: "OK",
      payload: { messageId: "em-1" },
    });
  });
});

describe("failures never throw and are logged as FAILED", () => {
  it("a timeout", async () => {
    const h = harness(() => {
      throw new IntegrationError("TIMEOUT", "No response within 10000 ms.");
    });
    const sms = getAdapter("sms", { config: config("mock"), http: h.http, log: h.log });
    const res = await sms.send("+260971234567", "Hello");
    expect(res).toEqual({
      ok: false,
      error: { code: "TIMEOUT", message: "No response within 10000 ms." },
      logId: "log-1",
    });
    expect(h.logs[0]).toMatchObject({
      adapter: "SMS",
      status: "FAILED",
      payload: { error: { code: "TIMEOUT" } },
    });
  });

  it("an HTTP error from the service", async () => {
    const h = harness(() => ({ status: 500, body: { error: "boom" } }));
    const erp = getAdapter("erp", { config: config("mock"), http: h.http, log: h.log });
    const res = await erp.pushOrder({
      externalRef: "o",
      accountRef: "a",
      accountName: "A",
      lineItems: [],
      total: 0,
    });
    expect(res).toMatchObject({
      ok: false,
      error: { code: "HTTP", httpStatus: 500, message: "boom" },
    });
    expect(h.logs[0]).toMatchObject({ adapter: "ERP", status: "FAILED" });
  });

  it("an unexpected exception", async () => {
    const h = harness(() => {
      throw new TypeError("fetch failed");
    });
    const tel = getAdapter("telephony", { config: config("mock"), http: h.http, log: h.log });
    expect(await tel.call("1", "2")).toMatchObject({
      ok: false,
      error: { code: "UNKNOWN", message: "fetch failed" },
    });
    expect(h.logs[0]?.status).toBe("FAILED");
  });

  it("a response without the expected id", async () => {
    const h = harness(() => ({ status: 200, body: {} }));
    const espf = getAdapter("espf", { config: config("mock"), http: h.http, log: h.log });
    expect(
      await espf.syncAccount({ externalRef: "a", name: "A", sector: "RETAIL", services: [] }),
    ).toMatchObject({ ok: false, error: { code: "INVALID_RESPONSE" } });
    expect(h.logs[0]?.status).toBe("FAILED");
  });

  it("an invalid request is rejected before any HTTP call, and still logged", async () => {
    const h = harness(() => ({ status: 200, body: { messageId: "x" } }));
    const email = getAdapter("email", { config: config("mock"), http: h.http, log: h.log });
    expect(await email.send({ to: "a@b.zm", subject: "No body" })).toMatchObject({
      ok: false,
      error: { code: "INVALID_REQUEST" },
    });
    expect(h.requests).toHaveLength(0);
    expect(h.logs[0]).toMatchObject({ adapter: "EMAIL", status: "FAILED" });
  });

  it("an SMS the provider reports as FAILED is returned but logged as FAILED", async () => {
    const h = harness(() => ({ status: 200, body: { id: "s", status: "rejected" } }));
    const sms = getAdapter("sms", { config: config("mock"), http: h.http, log: h.log });
    expect(await sms.send("+260971234567", "x")).toMatchObject({
      ok: true,
      data: { status: "FAILED" },
    });
    expect(h.logs[0]?.status).toBe("FAILED");
  });

  it("a failing log write still returns the call result", async () => {
    const h = harness(() => ({ status: 200, body: { callId: "c-9" } }));
    const tel = getAdapter("telephony", {
      config: config("mock"),
      http: h.http,
      log: async () => {
        throw new Error("db down");
      },
    });
    expect(await tel.call("1", "2")).toEqual({ ok: true, data: { callId: "c-9" }, logId: null });
  });

  it("a broken environment gives a CONFIG failure per call, logged, instead of a crash", async () => {
    vi.stubEnv("INTEGRATIONS_URL", "");
    const h = harness(() => ({ status: 200, body: {} }));
    const sms = getAdapter("sms", { http: h.http, log: h.log });
    const res = await sms.send("+260971234567", "x");
    expect(res).toMatchObject({ ok: false, error: { code: "CONFIG" } });
    expect(h.requests).toHaveLength(0);
    expect(h.logs[0]).toMatchObject({ adapter: "SMS", status: "FAILED" });
  });
});

describe("WhatsApp names the CRM workspace (own number through BalloAds)", () => {
  it("live sends carry the workspace, so BalloAds sends from its own number", async () => {
    const h = harness(() => ({ status: 200, body: { messageId: "wamid.1", status: "Sent" } }));
    const res = await getAdapter("whatsapp", {
      config: config("live"),
      http: h.http,
      log: h.log,
      now: h.now,
      organisationId: "org_ws1",
    }).send({ to: "+260971234567", title: "Luangwa Networks", body: "Hello" });
    expect(res.ok).toBe(true);
    expect(h.requests[0]?.url).toBe("https://app-api-dev.balloads.com/v1/messaging/whatsapp/send");
    expect(h.requests[0]?.body).toEqual({
      message: "Hello",
      subject: "Luangwa Networks",
      recipients: ["260971234567"],
      workspaceId: "org_ws1",
    });
  });

  it("mock sends are unchanged", async () => {
    const h = harness(() => ({ status: 200, body: { id: "m1", status: "SENT" } }));
    await getAdapter("whatsapp", {
      config: config("mock"),
      http: h.http,
      log: h.log,
      now: h.now,
      organisationId: "org_ws1",
    }).send({ to: "+260971234567", title: "T", body: "Hello" });
    expect(JSON.stringify(h.requests[0]?.body)).not.toContain("workspaceId");
  });
});

describe("WhatsApp's own message id from a workspace send", () => {
  it("keeps results[0].messageId, so receipts find the message", async () => {
    const h = harness(() => ({
      status: 200,
      body: {
        requestId: "req-9",
        results: [{ recipient: "260971234567", messageId: "wamid.HBg" }],
      },
    }));
    const res = await getAdapter("whatsapp", {
      config: config("live"),
      http: h.http,
      log: h.log,
      now: h.now,
      organisationId: "org_ws1",
    }).send({ to: "+260971234567", title: "T", body: "Hello" });
    expect(res.ok && res.data.id).toBe("wamid.HBg");
  });
});
