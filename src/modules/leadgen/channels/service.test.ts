import { describe, expect, it } from "vitest";

import type { HttpRequest } from "@/modules/integrations/types";

import {
  expiryFrom,
  isTokenRefusal,
  oauthProviderOf,
  providerAvailable,
  providerClient,
  type ChannelAppSettings,
} from "./providers";
import {
  isOAuthProvider,
  newNonce,
  OAUTH_STATE_TTL_SECONDS,
  signOAuthState,
  tokenExpiring,
  verifyOAuthState,
} from "./service";
import { IntegrationError } from "@/modules/integrations/service";

// E13-05: the Connect flow (OAuth) for Meta, LinkedIn and TikTok. The state ties a callback to
// the admin, organisation and browser that started it; a token about to expire needs attention.

const SECRET = "auth-secret-for-tests-0123456789abcdef";
const NOW = 1_800_000_000;
const state = {
  organisationId: "org1",
  userId: "u1",
  provider: "meta" as const,
  nonce: "n1",
  expires: NOW + OAUTH_STATE_TTL_SECONDS,
};

describe("OAuth state", () => {
  it("round-trips a state signed with our secret", () => {
    expect(verifyOAuthState(signOAuthState(state, SECRET), SECRET, NOW)).toEqual(state);
  });

  it("refuses a forged, tampered, expired or malformed state", () => {
    const signed = signOAuthState(state, SECRET);
    expect(verifyOAuthState(signed, "another-secret-0123456789abcdefghij", NOW)).toBeNull();
    const [payload, mac] = signed.split(".");
    const other = Buffer.from(
      JSON.stringify({ o: "org2", u: "u1", p: "meta", n: "n1", e: NOW + 60 }),
    ).toString("base64url");
    expect(verifyOAuthState(`${other}.${mac}`, SECRET, NOW)).toBeNull();
    expect(verifyOAuthState(signed, SECRET, state.expires + 1)).toBeNull();
    expect(verifyOAuthState(`${payload}`, SECRET, NOW)).toBeNull();
    expect(verifyOAuthState(`${signed}.x`, SECRET, NOW)).toBeNull();
    expect(verifyOAuthState(null, SECRET, NOW)).toBeNull();
    expect(verifyOAuthState(`${payload}.short`, SECRET, NOW)).toBeNull();
  });

  it("refuses a signed state with the wrong shape or an unknown provider", () => {
    const forge = (v: unknown) => {
      const p = Buffer.from(typeof v === "string" ? v : JSON.stringify(v)).toString("base64url");
      // Re-sign through the real signer's format by signing a state and swapping the payload.
      const signed = signOAuthState(state, SECRET);
      return { p, mac: signed.split(".")[1] };
    };
    const bad = forge({ o: "org1", u: "u1", p: "myspace", n: "n", e: NOW + 60 });
    expect(verifyOAuthState(`${bad.p}.${bad.mac}`, SECRET, NOW)).toBeNull();
    const wrongShape = signOAuthState({ ...state, provider: "x" as "meta" }, SECRET);
    expect(verifyOAuthState(wrongShape, SECRET, NOW)).toBeNull();
    const noUser = signOAuthState({ ...state, userId: 5 as unknown as string }, SECRET);
    expect(verifyOAuthState(noUser, SECRET, NOW)).toBeNull();
  });

  it("makes fresh nonces and knows the providers", () => {
    expect(newNonce()).not.toBe(newNonce());
    expect(isOAuthProvider("linkedin")).toBe(true);
    expect(isOAuthProvider("myspace")).toBe(false);
  });
});

describe("tokenExpiring", () => {
  const now = new Date("2026-12-03T00:00:00Z");
  it("is true within seven days or after expiry, false for later or no expiry", () => {
    expect(tokenExpiring(new Date("2026-12-09T00:00:00Z"), now)).toBe(true);
    expect(tokenExpiring(new Date("2026-12-01T00:00:00Z"), now)).toBe(true);
    expect(tokenExpiring(new Date("2026-12-20T00:00:00Z"), now)).toBe(false);
    expect(tokenExpiring(null, now)).toBe(false);
  });
});

describe("providers", () => {
  const mock: ChannelAppSettings = {
    mode: "mock",
    integrationsUrl: "http://mock:4100",
    meta: { graphUrl: "https://graph.facebook.com/v21.0" },
    linkedin: {},
    tiktok: {},
  };
  const live: ChannelAppSettings = {
    ...mock,
    mode: "live",
    meta: { appId: "app", appSecret: "sec", graphUrl: "https://graph.facebook.com/v21.0" },
    linkedin: { clientId: "li", clientSecret: "lis" },
    tiktok: { appId: "tt", appSecret: "tts" },
  };
  const now = new Date("2026-12-03T00:00:00Z");

  it("knows which app a connection belongs to and whether it is configured", () => {
    expect(oauthProviderOf("INSTAGRAM")).toBe("meta");
    expect(oauthProviderOf("TIKTOK")).toBe("tiktok");
    expect(oauthProviderOf("MAILBOX")).toBeNull();
    expect(providerAvailable("meta", mock)).toBe(true);
    expect(providerAvailable("meta", { ...mock, mode: "live" })).toBe(false);
    expect(providerAvailable("linkedin", live)).toBe(true);
    expect(providerAvailable("tiktok", live)).toBe(true);
    expect(expiryFrom(3600, now)?.toISOString()).toBe("2026-12-03T01:00:00.000Z");
    expect(expiryFrom(0, now)).toBeNull();
  });

  it("the mock grants accounts through mock-integrations and skips the consent screen", async () => {
    const calls: HttpRequest[] = [];
    const http = async (req: HttpRequest) => {
      calls.push(req);
      if (req.url.endsWith("/token")) {
        return {
          status: 200,
          body: {
            access_token: "at",
            refresh_token: "rt",
            expires_in: 60,
            accounts: [{ provider: "FACEBOOK", id: "p1", name: "Page" }, { provider: "X" }],
          },
        };
      }
      return { status: 200, body: {} };
    };
    const c = providerClient("meta", mock, http, () => now);
    const url = new URL(c.authorizeUrl("st", "https://app.test/channels/meta/callback"));
    expect(url.origin + url.pathname).toBe("https://app.test/channels/meta/callback");
    expect(url.searchParams.get("state")).toBe("st");
    expect(url.searchParams.get("code")).toMatch(/^mock_meta_/);
    const got = await c.exchange("code", "r");
    expect(got).toEqual([
      {
        provider: "FACEBOOK",
        id: "p1",
        name: "Page",
        token: { accessToken: "at", refreshToken: "rt" },
        expiresAt: new Date(now.getTime() + 60_000),
      },
    ]);
    const fresh = await c.refresh(
      { provider: "FACEBOOK", id: "p1" },
      { accessToken: "at", refreshToken: "rt" },
    );
    expect(fresh?.token.accessToken).toBe("at");
    expect(await c.refresh({ provider: "FACEBOOK", id: "p1" }, { accessToken: "at" })).toBeNull();
    await c.subscribe({ provider: "FACEBOOK", id: "p1" }, { accessToken: "at" });
    await c.unsubscribe({ provider: "FACEBOOK", id: "p1" }, { accessToken: "at" });
    await c.revoke({ provider: "FACEBOOK", id: "p1" }, { accessToken: "at" });
    expect(calls.map((r) => r.url)).toContain("http://mock:4100/oauth/meta/revoke");
  });

  it("Meta live: pages, their Instagram accounts and granted WhatsApp accounts", async () => {
    const http = async (req: HttpRequest) => {
      const u = new URL(req.url);
      if (u.pathname.endsWith("/oauth/access_token")) {
        return {
          status: 200,
          body: { access_token: u.searchParams.get("code") ? "short" : "long", expires_in: 3600 },
        };
      }
      if (u.pathname.endsWith("/me/accounts")) {
        return {
          status: 200,
          body: {
            data: [
              {
                id: "p1",
                name: "Page",
                access_token: "pt",
                instagram_business_account: { id: "ig1", username: "shop" },
              },
              { id: "p2" },
            ],
          },
        };
      }
      if (u.pathname.endsWith("/debug_token")) {
        return {
          status: 200,
          body: {
            data: {
              granular_scopes: [
                { scope: "whatsapp_business_management", target_ids: ["w1"] },
                { scope: "other", target_ids: ["x"] },
              ],
            },
          },
        };
      }
      if (u.pathname.endsWith("/w1")) return { status: 200, body: { name: "WA" } };
      return { status: 200, body: { success: true } };
    };
    const c = providerClient("meta", live, http, () => now);
    expect(c.authorizeUrl("st", "https://app.test/cb")).toContain(
      "https://www.facebook.com/v21.0/dialog/oauth",
    );
    const got = await c.exchange("code", "https://app.test/cb");
    expect(got.map((a) => [a.provider, a.id, a.name])).toEqual([
      ["FACEBOOK", "p1", "Page"],
      ["INSTAGRAM", "ig1", "shop"],
      ["WHATSAPP", "w1", "WA"],
    ]);
    expect(got[0]!.token).toEqual({ accessToken: "pt", userToken: "long" });
    expect(got[2]!.expiresAt).toEqual(new Date(now.getTime() + 3_600_000));
    expect(await c.refresh({ provider: "FACEBOOK", id: "p1" }, { accessToken: "pt" })).toBeNull();
    await c.subscribe({ provider: "INSTAGRAM", id: "ig1" }, { accessToken: "pt" });
    await c.subscribe({ provider: "FACEBOOK", id: "p1" }, { accessToken: "pt" });
    await c.unsubscribe({ provider: "WHATSAPP", id: "w1" }, { accessToken: "ut" });
    await c.unsubscribe({ provider: "INSTAGRAM", id: "ig1" }, { accessToken: "pt" });
    await c.revoke({ provider: "FACEBOOK", id: "p1" }, { accessToken: "pt", userToken: "long" });
  });

  it("LinkedIn live: ad accounts from the token, refresh and revoke with a form body", async () => {
    const forms: Record<string, string>[] = [];
    const http = async (req: HttpRequest) => {
      if (req.form) forms.push(req.form);
      if (req.url.includes("adAccountUsers")) {
        return { status: 200, body: { elements: [{ account: "urn:li:sponsoredAccount:55" }, {}] } };
      }
      return { status: 200, body: { access_token: "lat", refresh_token: "lrt", expires_in: 100 } };
    };
    const c = providerClient("linkedin", live, http, () => now);
    expect(c.authorizeUrl("st", "https://app.test/cb")).toContain(
      "linkedin.com/oauth/v2/authorization",
    );
    const got = await c.exchange("code", "https://app.test/cb");
    expect(got.map((a) => [a.provider, a.id])).toEqual([["LINKEDIN", "55"]]);
    const fresh = await c.refresh(
      { provider: "LINKEDIN", id: "55" },
      { accessToken: "a", refreshToken: "r" },
    );
    expect(fresh?.token.refreshToken).toBe("lrt");
    expect(await c.refresh({ provider: "LINKEDIN", id: "55" }, { accessToken: "a" })).toBeNull();
    await c.revoke({ provider: "LINKEDIN", id: "55" }, { accessToken: "a" });
    await c.subscribe({ provider: "LINKEDIN", id: "55" }, { accessToken: "a" });
    await c.unsubscribe({ provider: "LINKEDIN", id: "55" }, { accessToken: "a" });
    expect(forms.map((f) => f.grant_type ?? "revoke")).toEqual([
      "authorization_code",
      "refresh_token",
      "revoke",
    ]);
  });

  it("TikTok live: advertiser ids; a refused code is a token refusal", async () => {
    let refuse = false;
    const http = async () =>
      refuse
        ? { status: 200, body: { code: 40001, message: "bad code" } }
        : {
            status: 200,
            body: { code: 0, data: { access_token: "tt", advertiser_ids: ["a1", 2] } },
          };
    const c = providerClient("tiktok", live, http, () => now);
    expect(c.authorizeUrl("st", "https://app.test/cb")).toContain(
      "business-api.tiktok.com/portal/auth",
    );
    expect((await c.exchange("code", "r")).map((a) => a.id)).toEqual(["a1", "2"]);
    expect(await c.refresh({ provider: "TIKTOK", id: "a1" }, { accessToken: "tt" })).toBeNull();
    await c.revoke({ provider: "TIKTOK", id: "a1" }, { accessToken: "tt" });
    await c.subscribe({ provider: "TIKTOK", id: "a1" }, { accessToken: "tt" });
    await c.unsubscribe({ provider: "TIKTOK", id: "a1" }, { accessToken: "tt" });
    refuse = true;
    const err = await c.exchange("code", "r").catch((e: unknown) => e);
    expect(isTokenRefusal(err)).toBe(true);
  });

  it("a provider error becomes an IntegrationError with its status", async () => {
    const http = async () => ({ status: 401, body: { error: { message: "Session has expired" } } });
    const err = await providerClient("meta", live, http, () => now)
      .exchange("c", "r")
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(IntegrationError);
    expect(isTokenRefusal(err)).toBe(true);
    expect(isTokenRefusal(new IntegrationError("HTTP", "boom", 500))).toBe(false);
    expect(isTokenRefusal(new Error("x"))).toBe(false);
  });
});
