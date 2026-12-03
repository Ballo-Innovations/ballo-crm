import { describe, expect, it } from "vitest";

import { createFetchHttpClient } from "../../http";
import { getAdapter, type RegistryConfig } from "../../registry";
import type { AppEnvName, IntegrationLogEntry, IntegrationMode } from "../../types";

import {
  LipilaPaymentsAdapter,
  fromLipilaAmount,
  mapLipilaStatus,
  parseLipilaState,
  toLipilaAmount,
} from ".";
import { signLipilaCallback, verifyLipilaSignature } from "./webhook";

// E12-10: the payments adapter. Lipila's wire format is unverified (third-party clients only);
// these tests pin what we send and how we read the answer. fetch is faked: no real call.

const API = "https://api.lipila.dev";
const KEY = "lsk_test_123";

type Call = { url: string; init: RequestInit };

function setup(
  opts: { mode?: IntegrationMode; appEnv?: AppEnvName; apiKey?: string; apiUrl?: string } = {},
  reply: (call: Call) => Response = () =>
    new Response(
      JSON.stringify({ referenceId: "REF-1", status: "Pending", identifier: "LP-1", amount: 900 }),
      { status: 200 },
    ),
) {
  const calls: Call[] = [];
  const logs: IntegrationLogEntry[] = [];
  const http = createFetchHttpClient(async (url, init) => {
    const call = { url, init };
    calls.push(call);
    return reply(call);
  });
  const config: RegistryConfig = {
    mode: opts.mode ?? "live",
    integrationsUrl: "http://mock-integrations:4100",
    timeoutMs: 50,
    balloads: { appEnv: opts.appEnv ?? "dev" },
    lipila: {
      appEnv: opts.appEnv ?? "dev",
      apiUrl: "apiUrl" in opts ? opts.apiUrl : API,
      apiKey: "apiKey" in opts ? opts.apiKey : KEY,
    },
  };
  const log = async (entry: IntegrationLogEntry) => {
    logs.push(entry);
    return { id: `log-${logs.length}` };
  };
  return { calls, logs, deps: { config, http, log } };
}

const collection = {
  reference: "REF-1",
  amount: 90_000,
  currency: "ZMW" as const,
  accountNumber: "260971234567",
  narration: "BalloCRM Starter, 2 users, 1 month",
  callbackUrl: "https://crm.example.com/api/v1/webhooks/lipila?org=acme",
};

describe("getAdapter('payments')", () => {
  it("is Lipila in live mode and the mock (same wire format) otherwise", () => {
    const live = getAdapter("payments", setup().deps);
    expect(live.provider).toBe("lipila");
    expect(live.impl).toBeInstanceOf(LipilaPaymentsAdapter);
    expect(getAdapter("payments", setup({ mode: "mock" }).deps).provider).toBe("mock");
  });

  it("asks Lipila for a mobile money collection in whole kwacha, with the key and callback", async () => {
    const s = setup();
    const res = await getAdapter("payments", s.deps).collectMobileMoney(collection);
    expect(res).toEqual({
      ok: true,
      logId: "log-1",
      data: { reference: "REF-1", status: "PENDING", providerRef: "LP-1", amount: 90_000 },
    });
    expect(s.calls[0]?.url).toBe(`${API}/api/v1/collections/mobile-money`);
    expect(s.calls[0]?.init.method).toBe("POST");
    expect(s.calls[0]?.init.headers).toMatchObject({
      "x-api-key": KEY,
      callbackUrl: collection.callbackUrl,
    });
    expect(JSON.parse(String(s.calls[0]?.init.body))).toEqual({
      referenceId: "REF-1",
      amount: 900,
      narration: collection.narration,
      accountNumber: "260971234567",
      currency: "ZMW",
      callbackUrl: collection.callbackUrl,
    });
  });

  it("logs the call with the payer's number masked and never the key", async () => {
    const s = setup();
    await getAdapter("payments", s.deps).collectMobileMoney(collection);
    expect(s.logs[0]).toMatchObject({ adapter: "PAYMENT", direction: "OUT", status: "OK" });
    const logged = JSON.stringify(s.logs);
    expect(logged).not.toContain(KEY);
    expect(logged).not.toContain("260971234567");
    expect(logged).toContain("*********567");
  });

  it("checks the status with a GET and the reference", async () => {
    const s = setup(
      {},
      () =>
        new Response(
          JSON.stringify({
            referenceId: "REF-1",
            status: "Successful",
            amount: 900,
            currency: "ZMW",
          }),
          {
            status: 200,
          },
        ),
    );
    const res = await getAdapter("payments", s.deps).checkStatus("REF-1");
    expect(res.ok && res.data).toEqual({
      reference: "REF-1",
      status: "SUCCEEDED",
      amount: 90_000,
      currency: "ZMW",
    });
    expect(s.calls[0]?.url).toBe(`${API}/api/v1/collections/check-status?referenceId=REF-1`);
    expect(s.calls[0]?.init.method).toBe("GET");
  });

  it("fails, logged and without throwing, when Lipila is not configured or answers an error", async () => {
    const blank = setup({ apiKey: undefined });
    const res = await getAdapter("payments", blank.deps).checkStatus("REF-1");
    expect(res).toMatchObject({ ok: false, error: { code: "CONFIG" } });
    expect(blank.calls).toHaveLength(0);
    expect(blank.logs[0]).toMatchObject({ status: "FAILED" });

    const denied = setup(
      {},
      () => new Response(JSON.stringify({ message: "Bad key" }), { status: 401 }),
    );
    const err = await getAdapter("payments", denied.deps).checkStatus("REF-1");
    expect(err).toMatchObject({
      ok: false,
      error: { code: "HTTP", httpStatus: 401, message: "Bad key" },
    });
  });

  it("refuses a live key outside prod and accepts it in prod", async () => {
    const dev = setup({ apiKey: "lpk_live_1" });
    const res = await getAdapter("payments", dev.deps).checkStatus("REF-1");
    expect(res).toMatchObject({ ok: false, error: { code: "CONFIG" } });
    const prod = setup({ appEnv: "prod", apiKey: "lpk_live_1" });
    expect((await getAdapter("payments", prod.deps).checkStatus("REF-1")).ok).toBe(true);
  });

  it("needs no key against the mock", async () => {
    const s = setup({ mode: "mock" });
    expect((await getAdapter("payments", s.deps).checkStatus("REF-1")).ok).toBe(true);
    expect(s.calls[0]?.url).toBe(
      "http://mock-integrations:4100/api/v1/collections/check-status?referenceId=REF-1",
    );
  });
});

describe("Lipila wire format", () => {
  it("maps status words the way payrail does; anything unknown stays pending", () => {
    expect(mapLipilaStatus("Successful")).toBe("SUCCEEDED");
    expect(mapLipilaStatus("success")).toBe("SUCCEEDED");
    expect(mapLipilaStatus("Failed")).toBe("FAILED");
    expect(mapLipilaStatus("Pending")).toBe("PENDING");
    expect(mapLipilaStatus("Unknown")).toBe("PENDING");
    expect(mapLipilaStatus("Reversed")).toBe("PENDING");
  });

  it("sends whole kwacha only", () => {
    expect(toLipilaAmount(45_000)).toBe(450);
    expect(() => toLipilaAmount(45_050)).toThrow(/whole kwacha/);
    expect(() => toLipilaAmount(0)).toThrow();
  });

  it("reads kwacha amounts back as ngwee", () => {
    expect(fromLipilaAmount(900)).toBe(90_000);
    expect(fromLipilaAmount("900.50")).toBe(90_050);
    expect(fromLipilaAmount(undefined)).toBeUndefined();
  });

  it("refuses an answer with no status", () => {
    expect(() => parseLipilaState({ referenceId: "x" }, "x")).toThrow(/no status/);
  });
});

describe("Lipila callback signature (Standard Webhooks, as payrail assumes)", () => {
  const secret = Buffer.from("a-secret-of-some-length").toString("base64");
  const body = JSON.stringify({ referenceId: "REF-1", status: "Successful" });
  const now = new Date("2026-12-03T10:00:00Z");
  const ts = String(Math.floor(now.getTime() / 1000));
  const signature = signLipilaCallback("evt_1", ts, body, secret);
  const headers = { id: "evt_1", timestamp: ts, signature };

  it("accepts a correct signature, also among several, and a whsec_ prefixed secret", () => {
    expect(signature).toMatch(/^v1,[A-Za-z0-9+/]+=*$/);
    expect(verifyLipilaSignature(headers, body, secret, now)).toBe(true);
    expect(
      verifyLipilaSignature({ ...headers, signature: `v1,bad ${signature}` }, body, secret, now),
    ).toBe(true);
    expect(verifyLipilaSignature(headers, body, `whsec_${secret}`, now)).toBe(true);
  });

  it("refuses a changed body, a wrong secret, a missing header or no secret", () => {
    expect(verifyLipilaSignature(headers, `${body} `, secret, now)).toBe(false);
    expect(verifyLipilaSignature(headers, body, Buffer.from("other").toString("base64"), now)).toBe(
      false,
    );
    expect(verifyLipilaSignature({ ...headers, id: null }, body, secret, now)).toBe(false);
    expect(verifyLipilaSignature(headers, body, undefined, now)).toBe(false);
  });

  it("refuses a timestamp more than five minutes away", () => {
    expect(verifyLipilaSignature(headers, body, secret, new Date(now.getTime() + 300_000))).toBe(
      true,
    );
    expect(verifyLipilaSignature(headers, body, secret, new Date(now.getTime() + 301_000))).toBe(
      false,
    );
    expect(verifyLipilaSignature(headers, body, secret, new Date(now.getTime() - 301_000))).toBe(
      false,
    );
  });
});
