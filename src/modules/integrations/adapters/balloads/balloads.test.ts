import { describe, expect, it } from "vitest";

import { createFetchHttpClient } from "../../http";
import { getAdapter, type RegistryConfig } from "../../registry";
import type { AppEnvName, IntegrationLogEntry } from "../../types";

import { BalloAdsEmailAdapter, BalloAdsSmsAdapter } from ".";

// E9-08: live BalloAds SMS and email adapters. fetch is faked: no real BalloAds call.

const API = "https://app-api-dev.balloads.com";
const TEST_KEY = "ba_test_abc123";

type Call = { url: string; init: RequestInit };

function setup(
  opts: { appEnv?: AppEnvName; apiKey?: string; apiUrl?: string } = {},
  reply: (call: Call) => Promise<Response> | Response = () =>
    new Response(JSON.stringify({ id: "msg-1", status: "queued" }), { status: 200 }),
) {
  const calls: Call[] = [];
  const logs: IntegrationLogEntry[] = [];
  const http = createFetchHttpClient(async (url, init) => {
    const call = { url, init };
    calls.push(call);
    return reply(call);
  });
  const config: RegistryConfig = {
    mode: "live",
    integrationsUrl: "http://mock-integrations:4100",
    timeoutMs: 20,
    balloads: {
      appEnv: opts.appEnv ?? "dev",
      apiUrl: "apiUrl" in opts ? opts.apiUrl : API,
      apiKey: "apiKey" in opts ? opts.apiKey : TEST_KEY,
      webhookSecret: "whsec",
    },
  };
  const log = async (entry: IntegrationLogEntry) => {
    logs.push(entry);
    return { id: `log-${logs.length}` };
  };
  return { calls, logs, deps: { config, http, log } };
}

const bodyOf = (call: Call | undefined) => JSON.parse(String(call?.init.body)) as unknown;

describe("BalloAdsSmsAdapter", () => {
  it("is what getAdapter('sms') returns in live mode", () => {
    expect(getAdapter("sms", setup().deps).impl).toBeInstanceOf(BalloAdsSmsAdapter);
  });

  it("posts the message with the API key and maps the reply", async () => {
    const s = setup();
    const res = await getAdapter("sms", s.deps).send("0971234567", "Your quote is ready");

    expect(res).toEqual({ ok: true, data: { id: "msg-1", status: "QUEUED" }, logId: "log-1" });
    expect(s.calls).toHaveLength(1);
    expect(s.calls[0]?.url).toBe(`${API}/v1/messaging/sms/send`);
    expect(s.calls[0]?.init.method).toBe("POST");
    expect(s.calls[0]?.init.headers).toMatchObject({ "x-api-key": TEST_KEY });
    expect(bodyOf(s.calls[0])).toEqual({
      message: "Your quote is ready",
      recipients: ["260971234567"],
    });
    expect(s.logs[0]).toMatchObject({
      adapter: "SMS",
      direction: "OUT",
      status: "OK",
      payload: { provider: "balloads", messageId: "msg-1" },
    });
  });

  it("never writes the API key into the log", async () => {
    const s = setup();
    await getAdapter("sms", s.deps).send("0971234567", "x");
    expect(JSON.stringify(s.logs)).not.toContain(TEST_KEY);
  });

  it("logs a BalloAds 401 as failed without throwing", async () => {
    const s = setup({}, () => new Response('{"error":"Invalid API key."}', { status: 401 }));
    const res = await getAdapter("sms", s.deps).send("0971234567", "x");
    expect(res).toMatchObject({
      ok: false,
      error: { code: "HTTP", httpStatus: 401, message: "Invalid API key." },
    });
    expect(s.logs[0]).toMatchObject({ adapter: "SMS", status: "FAILED" });
  });

  it("logs a 400 problem response with its detail", async () => {
    const s = setup(
      {},
      () =>
        new Response(JSON.stringify({ detail: "At least one recipient is required." }), {
          status: 400,
        }),
    );
    expect(await getAdapter("sms", s.deps).send("0971234567", "x")).toMatchObject({
      ok: false,
      error: { code: "HTTP", httpStatus: 400, message: "At least one recipient is required." },
    });
  });

  it("logs a timeout as failed without throwing", async () => {
    const s = setup(
      {},
      ({ init }) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener("abort", () => reject(new Error("aborted")));
        }),
    );
    const res = await getAdapter("sms", s.deps).send("0971234567", "x");
    expect(res).toMatchObject({ ok: false, error: { code: "TIMEOUT" } });
    expect(s.logs[0]).toMatchObject({ status: "FAILED", payload: { error: { code: "TIMEOUT" } } });
  });
});

describe("BalloAdsEmailAdapter", () => {
  it("is what getAdapter('email') returns in live mode", () => {
    expect(getAdapter("email", setup().deps).impl).toBeInstanceOf(BalloAdsEmailAdapter);
  });

  it("posts the email in the BalloAds shape", async () => {
    const s = setup({}, () => new Response(JSON.stringify({ messageId: "em-7" }), { status: 202 }));
    const res = await getAdapter("email", s.deps).send({
      to: "ruth@kafue.zm",
      subject: "Proposal",
      templateId: "tpl-proposal",
      variables: { name: "Ruth" },
    });
    expect(res).toEqual({ ok: true, data: { messageId: "em-7" }, logId: "log-1" });
    expect(s.calls[0]?.url).toBe(`${API}/v1/messaging/email/send`);
    expect(s.calls[0]?.init.headers).toMatchObject({ "x-api-key": TEST_KEY });
    expect(bodyOf(s.calls[0])).toEqual({
      recipients: ["ruth@kafue.zm"],
      subject: "Proposal",
      templateId: "tpl-proposal",
      variables: { name: "Ruth" },
    });
    expect(s.logs[0]).toMatchObject({ adapter: "EMAIL", status: "OK" });
  });

  it("logs a network error as failed without throwing", async () => {
    const s = setup({}, () => {
      throw new TypeError("getaddrinfo ENOTFOUND");
    });
    const res = await getAdapter("email", s.deps).send({ to: "a@b.zm", subject: "S", text: "t" });
    expect(res).toMatchObject({ ok: false, error: { code: "NETWORK" } });
    expect(s.logs[0]).toMatchObject({ adapter: "EMAIL", status: "FAILED" });
  });
});

describe("test mode outside prod", () => {
  it.each(["local", "dev", "stage"] as const)(
    "refuses a live key on %s before sending anything",
    async (appEnv) => {
      const s = setup({ appEnv, apiKey: "ba_live_realmoney" });
      const res = await getAdapter("sms", s.deps).send("0971234567", "x");
      expect(res).toMatchObject({ ok: false, error: { code: "CONFIG" } });
      expect(s.calls).toHaveLength(0);
      expect(s.logs[0]).toMatchObject({ status: "FAILED" });
      expect(JSON.stringify(s.logs)).not.toContain("ba_live_realmoney");
    },
  );

  it("refuses a key that is not a test key on stage, for email too", async () => {
    const s = setup({ appEnv: "stage", apiKey: "something-else" });
    expect(
      await getAdapter("email", s.deps).send({ to: "a@b.zm", subject: "S", text: "t" }),
    ).toMatchObject({ ok: false, error: { code: "CONFIG" } });
    expect(s.calls).toHaveLength(0);
  });

  it("allows a live key on prod", async () => {
    const s = setup({ appEnv: "prod", apiKey: "ba_live_prod" });
    expect(await getAdapter("sms", s.deps).send("0971234567", "x")).toMatchObject({ ok: true });
    expect(s.calls[0]?.init.headers).toMatchObject({ "x-api-key": "ba_live_prod" });
  });

  it("fails as CONFIG, logged, when the URL or key is missing", async () => {
    const noUrl = setup({ apiUrl: undefined });
    expect(await getAdapter("sms", noUrl.deps).send("0971234567", "x")).toMatchObject({
      ok: false,
      error: { code: "CONFIG", message: "BALLOADS_API_URL is not set." },
    });
    const noKey = setup({ apiKey: undefined });
    expect(await getAdapter("sms", noKey.deps).send("0971234567", "x")).toMatchObject({
      ok: false,
      error: { code: "CONFIG", message: "BALLOADS_API_KEY is not set." },
    });
    expect(noUrl.calls.length + noKey.calls.length).toBe(0);
    expect(noKey.logs[0]?.status).toBe("FAILED");
  });
});
