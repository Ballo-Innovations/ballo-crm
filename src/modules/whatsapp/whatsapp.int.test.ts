import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import type { HttpClient, HttpRequest } from "@/modules/integrations/types";
import type { ProviderClient } from "@/modules/leadgen/channels/providers";
import type { ChannelConfig } from "@/modules/leadgen/channels/store";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import {
  completeWhatsAppSignup,
  disconnectWhatsAppNumber,
  getWhatsAppView,
  ownWhatsAppSender,
  type WhatsAppConfig,
} from "./store";

// WhatsApp Business on the organisation's own number (Embedded Signup, ported from BalloAds):
// an admin connects a number, it is stored with its token sealed and audited, it becomes the
// sending number, one business account belongs to one workspace, and Disconnect removes it.
// Meta is a fake HTTP client that records every call: no network.

const TAG = `wa${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const KEY = `${TAG}-leadgen-encryption-key-at-least-32-chars`;
const AT = new Date("2026-12-08T09:00:00.000Z");
const WABA = `9${Date.now()}`;
const PHONE = `8${Date.now()}`;

const LIVE: WhatsAppConfig = {
  mode: "live",
  appId: "app1",
  appSecret: "secret1",
  configId: "cfg1",
  graphUrl: "https://graph.invalid/v22.0",
  key: KEY,
};

const calls: HttpRequest[] = [];
const meta: HttpClient = async (req) => {
  calls.push(req);
  const path = new URL(req.url).pathname;
  if (path.endsWith("/oauth/access_token")) {
    const long = req.url.includes("fb_exchange_token");
    return {
      status: 200,
      body: {
        access_token: long ? "long-token" : "short-token",
        expires_in: long ? 5_184_000 : 3600,
      },
    };
  }
  if (path.endsWith("/subscribed_apps")) return { status: 200, body: { success: true } };
  if (path.endsWith("/register"))
    return { status: 400, body: { error: { code: 133010, message: "already registered" } } };
  return {
    status: 200,
    body: { display_phone_number: "+260 97 555 0101", verified_name: "Luangwa Networks" },
  };
};

const NO_REVOKE: ProviderClient = {
  authorizeUrl: () => "",
  exchange: async () => [],
  refresh: async () => null,
  revoke: async () => undefined,
  subscribe: async () => undefined,
  unsubscribe: async () => undefined,
};
const CHANNEL: ChannelConfig = {
  settings: {
    mode: "mock",
    integrationsUrl: "http://mock.invalid",
    meta: { graphUrl: "https://graph.invalid" },
    linkedin: {},
    tiktok: {},
  },
  key: KEY,
  stateSecret: `${TAG}-state-secret-0123456789abcdef`,
  appUrl: "https://app.test",
};

let a: TestOrg;
let b: TestOrg;
let adminA: SessionUser;
let repA: SessionUser;
let adminB: SessionUser;

beforeAll(async () => {
  a = await createTestOrg(`${TAG}-a`);
  b = await createTestOrg(`${TAG}-b`);
  adminA = await a.user("admin", "ADMIN");
  repA = await a.user("rep", "REP");
  adminB = await b.user("admin", "ADMIN");
}, 120_000);

afterAll(async () => {
  await b?.remove();
  await a?.remove();
});

const input = { code: "c1", wabaId: WABA, phoneNumberId: PHONE };

describe("WhatsApp own number", () => {
  it("shows the shared number before anything is connected", async () => {
    const view = await getWhatsAppView(adminA, { config: LIVE, now: AT });
    expect(view.number).toBeNull();
    expect(view.available).toBe(true);
    expect(view.signup).toEqual({
      appId: "app1",
      configId: "cfg1",
      graphVersion: "v22.0",
      mock: false,
    });
    expect(await ownWhatsAppSender(a.id, KEY)).toBeNull();
  });

  it("is not available without the config id", async () => {
    const view = await getWhatsAppView(adminA, { config: { ...LIVE, configId: undefined } });
    expect(view).toMatchObject({ available: false, signup: null });
    await expect(
      completeWhatsAppSignup(adminA, input, {
        config: { ...LIVE, configId: undefined },
        http: meta,
      }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
  });

  it("is for admins only", async () => {
    await expect(getWhatsAppView(repA, { config: LIVE })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(
      completeWhatsAppSignup(repA, input, { config: LIVE, http: meta }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("refuses input Meta did not hand back", async () => {
    await expect(
      completeWhatsAppSignup(adminA, { ...input, phoneNumberId: "" }, { config: LIVE, http: meta }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
  });

  it("connects: long-lived token, webhooks subscribed, number registered, token sealed, audited", async () => {
    calls.length = 0;
    const out = await completeWhatsAppSignup(adminA, input, { config: LIVE, http: meta, now: AT });
    expect(out).toEqual({ phoneRegistered: true, displayPhoneNumber: "+260 97 555 0101" });
    expect(calls.map((c) => `${c.method} ${new URL(c.url).pathname}`)).toEqual([
      "GET /v22.0/oauth/access_token",
      "GET /v22.0/oauth/access_token",
      `POST /v22.0/${WABA}/subscribed_apps`,
      `POST /v22.0/${PHONE}/register`,
      `GET /v22.0/${PHONE}`,
    ]);
    expect(calls[2]!.headers).toEqual({ authorization: "Bearer long-token" });

    const row = await a.db.channelConnection.findFirstOrThrow({ where: { provider: "WHATSAPP" } });
    expect(row).toMatchObject({
      externalAccountId: WABA,
      phoneNumberId: PHONE,
      displayPhoneNumber: "+260 97 555 0101",
      verifiedName: "Luangwa Networks",
      status: "CONNECTED",
      connectedById: adminA.id,
    });
    expect(row.token).not.toContain("long-token");
    expect(row.tokenExpiresAt?.getTime()).toBe(AT.getTime() + 5_184_000 * 1000);

    const audit = await a.db.auditLog.findFirst({
      where: { entity: "ChannelConnection", entityId: row.id },
    });
    expect(audit?.action).toBe("CREATE");
    expect(JSON.stringify(audit?.after)).not.toContain("token");

    expect(await ownWhatsAppSender(a.id, KEY)).toEqual({
      phoneNumberId: PHONE,
      accessToken: "long-token",
    });
    const view = await getWhatsAppView(adminA, { config: LIVE, now: AT });
    expect(view.number).toMatchObject({
      displayPhoneNumber: "+260 97 555 0101",
      businessAccountId: WABA,
      phoneNumberId: PHONE,
      health: "CONNECTED",
    });
  });

  it("keeps one business account in one workspace", async () => {
    await expect(
      completeWhatsAppSignup(adminB, input, { config: LIVE, http: meta }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await b.db.channelConnection.count()).toBe(0);
  });

  it("reports a Meta refusal in Meta's words and stores nothing new", async () => {
    const refusing: HttpClient = async () => ({
      status: 400,
      body: { error: { message: "This authorization code has expired." } },
    });
    await expect(
      completeWhatsAppSignup(
        adminB,
        { ...input, wabaId: `${WABA}7` },
        { config: LIVE, http: refusing },
      ),
    ).rejects.toThrow("This authorization code has expired.");
    expect(await b.db.channelConnection.count()).toBe(0);
  });

  it("connects a sample number in mock mode without calling Meta", async () => {
    calls.length = 0;
    const out = await completeWhatsAppSignup(
      adminB,
      { code: "mock", wabaId: `${WABA}1`, phoneNumberId: `${PHONE}1` },
      { config: { mode: "mock", graphUrl: "https://graph.invalid", key: KEY }, http: meta },
    );
    expect(out.phoneRegistered).toBe(true);
    expect(calls).toHaveLength(0);
    expect(await ownWhatsAppSender(b.id, KEY)).toMatchObject({ phoneNumberId: `${PHONE}1` });
  });

  it("stops sending from a number whose token has expired", async () => {
    await a.db.channelConnection.updateMany({
      where: { provider: "WHATSAPP" },
      data: { tokenExpiresAt: new Date(Date.now() - 1000) },
    });
    expect(await ownWhatsAppSender(a.id, KEY)).toBeNull();
    const view = await getWhatsAppView(adminA, { config: LIVE });
    expect(view.number?.health).toBe("EXPIRED");
  });

  it("disconnects: the number and its token are gone, WhatsApp goes from the shared number", async () => {
    await disconnectWhatsAppNumber(adminA, { config: CHANNEL, client: () => NO_REVOKE });
    expect(await a.db.channelConnection.count({ where: { provider: "WHATSAPP" } })).toBe(0);
    expect((await getWhatsAppView(adminA, { config: LIVE })).number).toBeNull();
    await expect(disconnectWhatsAppNumber(adminA)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});
