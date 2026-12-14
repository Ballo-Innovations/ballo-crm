import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import type { HttpClient, HttpRequest } from "@/modules/integrations/types";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import {
  completeWhatsAppSignup,
  disconnectWhatsAppNumber,
  getWhatsAppView,
  hasOwnWhatsAppNumber,
  type WhatsAppConfig,
} from "./store";

// WhatsApp Business on the workspace's own number, connected through BalloAds (it holds the Meta
// app and the token): an admin connects a number, BalloAds is told where to forward replies, the
// number is kept here without a token and audited, one business account belongs to one
// workspace, and Disconnect removes it at BalloAds and here. BalloAds is a fake: no network.

const TAG = `wa${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const WABA = `9${Date.now()}`;
const PHONE = `8${Date.now()}`;
const AT = new Date("2026-12-14T09:00:00.000Z");

const LIVE: WhatsAppConfig = {
  mode: "live",
  balloads: {
    appEnv: "prod",
    apiUrl: "https://balloads.invalid",
    apiKey: "ba_live_test",
    allowLive: true,
  },
  appUrl: "https://crm.test",
};
const deps = (http: HttpClient) => ({ config: LIVE, http, now: AT, webhookSecret: "s3cret" });

const calls: HttpRequest[] = [];
let connected = false;
const balloads: HttpClient = async (req) => {
  calls.push(req);
  const path = new URL(req.url).pathname;
  if (path.endsWith("/embedded-signup/config"))
    return {
      status: 200,
      body: {
        enabled: true,
        appId: "app1",
        configId: "cfg1",
        graphApiVersion: "v22.0",
        sessionInfoVersion: "3",
      },
    };
  if (req.method === "PUT") {
    connected = true;
    return {
      status: 200,
      body: {
        workspaceId: path.split("/").pop(),
        phoneNumberId: PHONE,
        businessAccountId: WABA,
        displayPhoneNumber: "+260 97 555 0101",
        verifiedName: "Luangwa Networks",
        tokenExpiresAt: "2027-02-12T09:00:00Z",
        phoneRegistered: true,
      },
    };
  }
  if (req.method === "DELETE") {
    const had = connected;
    connected = false;
    return { status: had ? 204 : 404, body: null };
  }
  return { status: 404, body: null };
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

describe("WhatsApp own number through BalloAds", () => {
  it("shows the shared number and BalloAds' signup settings before anything is connected", async () => {
    const view = await getWhatsAppView(adminA, deps(balloads));
    expect(view.number).toBeNull();
    expect(view.signup).toEqual({
      appId: "app1",
      configId: "cfg1",
      graphVersion: "v22.0",
      sessionInfoVersion: "3",
      mock: false,
    });
    expect(calls.at(-1)?.headers).toEqual({ "x-api-key": "ba_live_test" });
    expect(await hasOwnWhatsAppNumber(a.id)).toBe(false);
  });

  it("is not available while BalloAds has it switched off", async () => {
    const off: HttpClient = async () => ({ status: 404, body: null });
    expect(await getWhatsAppView(adminA, deps(off))).toMatchObject({
      available: false,
      signup: null,
    });
    await expect(completeWhatsAppSignup(adminA, input, deps(off))).rejects.toThrow(
      "isn't switched on at BalloAds",
    );
    expect(await a.db.channelConnection.count()).toBe(0);
  });

  it("is for admins only and refuses input Meta did not hand back", async () => {
    await expect(getWhatsAppView(repA, deps(balloads))).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(
      completeWhatsAppSignup(adminA, { ...input, phoneNumberId: "" }, deps(balloads)),
    ).rejects.toMatchObject({ code: "VALIDATION" });
  });

  it("connects through BalloAds with the webhook to forward replies to, keeps no token, audits", async () => {
    calls.length = 0;
    const out = await completeWhatsAppSignup(adminA, input, deps(balloads));
    expect(out).toEqual({ phoneRegistered: true, displayPhoneNumber: "+260 97 555 0101" });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      method: "PUT",
      url: `https://balloads.invalid/v1/messaging/whatsapp/workspaces/${a.id}`,
      headers: { "x-api-key": "ba_live_test" },
      body: {
        code: "c1",
        wabaId: WABA,
        phoneNumberId: PHONE,
        webhookUrl: `https://crm.test/api/v1/webhooks/balloads?org=${encodeURIComponent(a.slug)}`,
        webhookSecret: "s3cret",
      },
    });

    const row = await a.db.channelConnection.findFirstOrThrow({ where: { provider: "WHATSAPP" } });
    expect(row).toMatchObject({
      externalAccountId: WABA,
      phoneNumberId: PHONE,
      displayPhoneNumber: "+260 97 555 0101",
      verifiedName: "Luangwa Networks",
      token: null,
      status: "CONNECTED",
      connectedById: adminA.id,
    });
    expect(row.tokenExpiresAt).toEqual(new Date("2027-02-12T09:00:00Z"));
    const audit = await a.db.auditLog.findFirst({
      where: { entity: "ChannelConnection", entityId: row.id },
    });
    expect(audit?.action).toBe("CREATE");
    expect(JSON.stringify(audit?.after)).not.toContain("s3cret");

    expect(await hasOwnWhatsAppNumber(a.id)).toBe(true);
    expect((await getWhatsAppView(adminA, deps(balloads))).number).toMatchObject({
      displayPhoneNumber: "+260 97 555 0101",
      businessAccountId: WABA,
      phoneNumberId: PHONE,
      health: "CONNECTED",
    });
  });

  it("keeps one business account in one workspace", async () => {
    calls.length = 0;
    await expect(completeWhatsAppSignup(adminB, input, deps(balloads))).rejects.toMatchObject({
      code: "CONFLICT",
    });
    expect(calls).toHaveLength(0);
    expect(await b.db.channelConnection.count()).toBe(0);
  });

  it("reports BalloAds' or Meta's reason and stores nothing", async () => {
    const refusing: HttpClient = async () => ({
      status: 502,
      body: { title: "Meta Graph request failed", detail: "This authorization code has expired." },
    });
    await expect(
      completeWhatsAppSignup(adminB, { ...input, wabaId: `${WABA}7` }, deps(refusing)),
    ).rejects.toThrow("This authorization code has expired.");
    const taken: HttpClient = async () => ({
      status: 409,
      body: { detail: "That number is connected to another workspace." },
    });
    await expect(
      completeWhatsAppSignup(adminB, { ...input, wabaId: `${WABA}8` }, deps(taken)),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await b.db.channelConnection.count()).toBe(0);
  });

  it("connects a sample number in mock mode without calling BalloAds", async () => {
    calls.length = 0;
    const out = await completeWhatsAppSignup(
      adminB,
      { code: "mock", wabaId: `${WABA}1`, phoneNumberId: `${PHONE}1` },
      { config: { ...LIVE, mode: "mock" }, http: balloads },
    );
    expect(out.phoneRegistered).toBe(true);
    expect(calls).toHaveLength(0);
    expect(await hasOwnWhatsAppNumber(b.id)).toBe(true);
  });

  it("warns once Meta's access has expired", async () => {
    await a.db.channelConnection.updateMany({
      where: { provider: "WHATSAPP" },
      data: { tokenExpiresAt: new Date(AT.getTime() - 1000) },
    });
    expect((await getWhatsAppView(adminA, deps(balloads))).number?.health).toBe("EXPIRED");
  });

  it("disconnects at BalloAds and here; WhatsApp goes from the shared number again", async () => {
    calls.length = 0;
    await disconnectWhatsAppNumber(adminA, deps(balloads));
    expect(calls.map((c) => `${c.method} ${new URL(c.url).pathname}`)).toEqual([
      `DELETE /v1/messaging/whatsapp/workspaces/${a.id}`,
    ]);
    expect(await a.db.channelConnection.count({ where: { provider: "WHATSAPP" } })).toBe(0);
    expect(await hasOwnWhatsAppNumber(a.id)).toBe(false);
    await expect(disconnectWhatsAppNumber(adminA, deps(balloads))).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });
});
