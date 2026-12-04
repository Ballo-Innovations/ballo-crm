// leadgen module - connecting an organisation's channel accounts (E13-05): the OAuth side of
// each platform-wide app. One client per provider; in mock mode (INTEGRATION_MODE=mock) every
// provider is served by mock-integrations, so the whole flow runs with no real app. No database
// here: the HTTP client and the settings are arguments, so this is tested without the network.
//
// The live endpoints follow each provider's public documentation (Meta Graph API v21, LinkedIn
// Marketing API, TikTok Business API v1.3). They have not been exercised with real app
// credentials yet (spec section 11: the apps are waiting on review); the mock speaks a simplified
// common protocol.

import type { ChannelProvider } from "@prisma/client";

import { IntegrationError } from "@/modules/integrations/service";
import type { HttpClient, HttpResponse } from "@/modules/integrations/types";

import type { OAuthProvider } from "../webhooks/types";

/** What is stored, sealed, in ChannelConnection.token. */
export type TokenSet = {
  accessToken: string;
  refreshToken?: string | null;
  /** The person's own token, kept where the provider revokes with it (Meta). */
  userToken?: string | null;
};

/** One account the person granted, with the token that acts for it. */
export type GrantedAccount = {
  provider: ChannelProvider;
  id: string;
  name: string | null;
  token: TokenSet;
  expiresAt: Date | null;
};

export type ChannelAppSettings = {
  mode: "mock" | "live";
  /** mock-integrations base URL. */
  integrationsUrl: string;
  meta: { appId?: string; appSecret?: string; graphUrl: string };
  linkedin: { clientId?: string; clientSecret?: string };
  tiktok: { appId?: string; appSecret?: string };
};

export interface ProviderClient {
  /** Where to send the browser to grant access. */
  authorizeUrl(state: string, redirectUri: string): string;
  /** The accounts the code grants, each with its token. */
  exchange(code: string, redirectUri: string): Promise<GrantedAccount[]>;
  /** A fresh token, or null when the provider has no refresh (the admin reconnects). */
  refresh(account: GrantedAccountRef, token: TokenSet): Promise<RefreshedToken | null>;
  /** Revokes the grant with the provider where its API allows. */
  revoke(account: GrantedAccountRef, token: TokenSet): Promise<void>;
  /** Subscribes the app to the account's webhooks, where the provider needs it per account. */
  subscribe(account: GrantedAccountRef, token: TokenSet): Promise<void>;
  unsubscribe(account: GrantedAccountRef, token: TokenSet): Promise<void>;
}

export type GrantedAccountRef = { provider: ChannelProvider; id: string };
export type RefreshedToken = { token: TokenSet; expiresAt: Date | null };

/** The providers of each OAuth app. */
export const OAUTH_ACCOUNT_PROVIDERS: Record<OAuthProvider, readonly ChannelProvider[]> = {
  meta: ["FACEBOOK", "INSTAGRAM", "WHATSAPP"],
  linkedin: ["LINKEDIN"],
  tiktok: ["TIKTOK"],
};

/** The OAuth app a connection's provider belongs to, or null for one connected otherwise. */
export function oauthProviderOf(provider: ChannelProvider): OAuthProvider | null {
  for (const [app, list] of Object.entries(OAUTH_ACCOUNT_PROVIDERS)) {
    if (list.includes(provider)) return app as OAuthProvider;
  }
  return null;
}

/** The lead sources that read a connected account of this kind; stopped when none is left. */
export const SOURCES_OF_PROVIDER: Partial<Record<ChannelProvider, readonly string[]>> = {
  FACEBOOK: ["facebook-messenger", "meta-comments", "meta-lead-ads"],
  INSTAGRAM: ["instagram-dm", "meta-comments"],
  WHATSAPP: ["whatsapp"],
  LINKEDIN: ["linkedin-lead-forms", "linkedin-companies"],
  TIKTOK: ["tiktok-leads"],
};

/** Whether the provider can be connected on this server. */
export function providerAvailable(provider: OAuthProvider, s: ChannelAppSettings): boolean {
  if (s.mode === "mock") return true;
  if (provider === "meta") return !!(s.meta.appId && s.meta.appSecret);
  if (provider === "linkedin") return !!(s.linkedin.clientId && s.linkedin.clientSecret);
  return !!(s.tiktok.appId && s.tiktok.appSecret);
}

const META_SCOPES = [
  "pages_show_list",
  "pages_messaging",
  "pages_manage_metadata",
  "pages_read_engagement",
  "leads_retrieval",
  "instagram_basic",
  "instagram_manage_messages",
  "instagram_manage_comments",
  "whatsapp_business_management",
  "whatsapp_business_messaging",
  "business_management",
];
const LINKEDIN_SCOPES = ["r_ads", "r_ads_leadgen_automation", "r_organization_admin"];
const LINKEDIN_VERSION = "202410";
const TIKTOK_API = "https://business-api.tiktok.com/open_api/v1.3";

function rec(v: unknown): Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : {};
}

function str(v: unknown): string | null {
  if (typeof v === "string" && v) return v;
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  return null;
}

/** An expiry from `expires_in` seconds; none for 0 or a missing value (a token that lasts). */
export function expiryFrom(expiresIn: unknown, now: Date): Date | null {
  const s = Number(expiresIn);
  return Number.isFinite(s) && s > 0 ? new Date(now.getTime() + s * 1000) : null;
}

/** The provider's answer, or an IntegrationError carrying the status (401 or 403: refused). */
function ok(res: HttpResponse, what: string): Record<string, unknown> {
  if (res.status >= 200 && res.status < 300) return rec(res.body);
  const body = rec(res.body);
  const message =
    str(rec(body.error).message) ??
    str(body.error_description) ??
    str(body.message) ??
    `HTTP ${res.status}`;
  throw new IntegrationError("HTTP", `${what}: ${message}`, res.status);
}

function url(base: string, path: string, query: Record<string, string> = {}): string {
  const u = new URL(base.replace(/\/+$/, "") + path);
  for (const [k, v] of Object.entries(query)) u.searchParams.set(k, v);
  return u.toString();
}

/**
 * mock-integrations' OAuth stand-in for every provider. The browser never leaves the app: the
 * "consent" is granted at once, by sending it straight to the callback with a mock code, since
 * mock-integrations is not reachable from the browser on the deployed environments.
 */
export function mockClient(
  provider: OAuthProvider,
  s: ChannelAppSettings,
  http: HttpClient,
  now: () => Date,
): ProviderClient {
  const base = (path: string) => url(s.integrationsUrl, `/oauth/${provider}${path}`);
  const accounts = (body: Record<string, unknown>, rotated?: TokenSet) => {
    const expiresAt = expiryFrom(body.expires_in, now());
    const token: TokenSet = rotated ?? {
      accessToken: str(body.access_token) ?? "",
      refreshToken: str(body.refresh_token),
    };
    const list = Array.isArray(body.accounts) ? body.accounts : [];
    return list.flatMap((a): GrantedAccount[] => {
      const r = rec(a);
      const id = str(r.id);
      const kind = str(r.provider) as ChannelProvider | null;
      return id && kind ? [{ provider: kind, id, name: str(r.name), token, expiresAt }] : [];
    });
  };
  return {
    authorizeUrl(state, redirectUri) {
      const code = `mock_${provider}_${Math.random().toString(36).slice(2, 12)}`;
      return url(redirectUri, "", { code, state });
    },
    async exchange(code) {
      const body = ok(await http({ method: "POST", url: base("/token"), body: { code } }), "Token");
      return accounts(body);
    },
    async refresh(_account, token) {
      if (!token.refreshToken) return null;
      const body = ok(
        await http({
          method: "POST",
          url: base("/token"),
          body: { refresh_token: token.refreshToken },
        }),
        "Refresh",
      );
      return {
        token: {
          accessToken: str(body.access_token) ?? "",
          refreshToken: str(body.refresh_token) ?? token.refreshToken,
        },
        expiresAt: expiryFrom(body.expires_in, now()),
      };
    },
    async revoke(account, token) {
      ok(
        await http({
          method: "POST",
          url: base("/revoke"),
          body: { account: account.id, token: token.accessToken },
        }),
        "Revoke",
      );
    },
    async subscribe(account) {
      ok(
        await http({
          method: "POST",
          url: base("/subscriptions"),
          body: { account: account.id, action: "subscribe" },
        }),
        "Subscribe",
      );
    },
    async unsubscribe(account) {
      ok(
        await http({
          method: "POST",
          url: base("/subscriptions"),
          body: { account: account.id, action: "unsubscribe" },
        }),
        "Unsubscribe",
      );
    },
  };
}

/** Meta: Facebook pages, their Instagram accounts and WhatsApp business accounts. */
export function metaClient(
  s: ChannelAppSettings,
  http: HttpClient,
  now: () => Date,
): ProviderClient {
  const graph = s.meta.graphUrl;
  const appId = s.meta.appId ?? "";
  const appSecret = s.meta.appSecret ?? "";
  const get = async (path: string, query: Record<string, string>, what: string) =>
    ok(await http({ method: "GET", url: url(graph, path, query) }), what);
  return {
    authorizeUrl(state, redirectUri) {
      const dialog = graph.replace("graph.facebook.com", "www.facebook.com").replace(/\/+$/, "");
      return url(dialog, "/dialog/oauth", {
        client_id: appId,
        redirect_uri: redirectUri,
        state,
        scope: META_SCOPES.join(","),
      });
    },
    async exchange(code, redirectUri) {
      const short = await get(
        "/oauth/access_token",
        { client_id: appId, client_secret: appSecret, redirect_uri: redirectUri, code },
        "Token",
      );
      const long = await get(
        "/oauth/access_token",
        {
          grant_type: "fb_exchange_token",
          client_id: appId,
          client_secret: appSecret,
          fb_exchange_token: str(short.access_token) ?? "",
        },
        "Long-lived token",
      );
      const userToken = str(long.access_token) ?? "";
      const userExpiry = expiryFrom(long.expires_in, now());
      const out: GrantedAccount[] = [];
      // Page tokens made from a long-lived user token do not expire.
      const pages = await get(
        "/me/accounts",
        {
          fields: "id,name,access_token,instagram_business_account{id,username}",
          access_token: userToken,
        },
        "Pages",
      );
      for (const p of Array.isArray(pages.data) ? pages.data : []) {
        const page = rec(p);
        const id = str(page.id);
        const pageToken = str(page.access_token);
        if (!id || !pageToken) continue;
        const token = { accessToken: pageToken, userToken };
        out.push({ provider: "FACEBOOK", id, name: str(page.name), token, expiresAt: null });
        const ig = rec(page.instagram_business_account);
        const igId = str(ig.id);
        if (igId)
          out.push({
            provider: "INSTAGRAM",
            id: igId,
            name: str(ig.username),
            token,
            expiresAt: null,
          });
      }
      // WhatsApp business accounts: the ids the person granted, from the token's scopes.
      const debug = await get(
        "/debug_token",
        { input_token: userToken, access_token: `${appId}|${appSecret}` },
        "Token scopes",
      );
      const scopes = Array.isArray(rec(debug.data).granular_scopes)
        ? (rec(debug.data).granular_scopes as unknown[])
        : [];
      const wabas = new Set<string>();
      for (const sc of scopes) {
        const r = rec(sc);
        if (r.scope !== "whatsapp_business_management") continue;
        for (const t of Array.isArray(r.target_ids) ? r.target_ids : []) {
          const id = str(t);
          if (id) wabas.add(id);
        }
      }
      for (const id of wabas) {
        const info = await get(
          `/${id}`,
          { fields: "name", access_token: userToken },
          "WhatsApp account",
        );
        out.push({
          provider: "WHATSAPP",
          id,
          name: str(info.name),
          token: { accessToken: userToken, userToken },
          expiresAt: userExpiry,
        });
      }
      return out;
    },
    // Meta has no refresh token: a long-lived user token is renewed by connecting again.
    async refresh() {
      return null;
    },
    async revoke(_account, token) {
      const t = token.userToken ?? token.accessToken;
      ok(
        await http({ method: "DELETE", url: url(graph, "/me/permissions", { access_token: t }) }),
        "Revoke",
      );
    },
    async subscribe(account, token) {
      // Instagram events arrive through its page's subscription.
      if (account.provider === "INSTAGRAM") return;
      const query: Record<string, string> = { access_token: token.accessToken };
      if (account.provider === "FACEBOOK")
        query.subscribed_fields = "messages,messaging_postbacks,feed,leadgen";
      ok(
        await http({ method: "POST", url: url(graph, `/${account.id}/subscribed_apps`, query) }),
        "Subscribe",
      );
    },
    async unsubscribe(account, token) {
      if (account.provider === "INSTAGRAM") return;
      ok(
        await http({
          method: "DELETE",
          url: url(graph, `/${account.id}/subscribed_apps`, { access_token: token.accessToken }),
        }),
        "Unsubscribe",
      );
    },
  };
}

/** LinkedIn: the ad accounts the person can read lead forms of (polled, no webhooks). */
export function linkedinClient(
  s: ChannelAppSettings,
  http: HttpClient,
  now: () => Date,
): ProviderClient {
  const clientId = s.linkedin.clientId ?? "";
  const clientSecret = s.linkedin.clientSecret ?? "";
  const oauth = "https://www.linkedin.com/oauth/v2";
  const tokenSet = (body: Record<string, unknown>, previous?: TokenSet): RefreshedToken => ({
    token: {
      accessToken: str(body.access_token) ?? "",
      refreshToken: str(body.refresh_token) ?? previous?.refreshToken ?? null,
    },
    expiresAt: expiryFrom(body.expires_in, now()),
  });
  return {
    authorizeUrl(state, redirectUri) {
      return url(oauth, "/authorization", {
        response_type: "code",
        client_id: clientId,
        redirect_uri: redirectUri,
        state,
        scope: LINKEDIN_SCOPES.join(" "),
      });
    },
    async exchange(code, redirectUri) {
      const body = ok(
        await http({
          method: "POST",
          url: `${oauth}/accessToken`,
          form: {
            grant_type: "authorization_code",
            code,
            redirect_uri: redirectUri,
            client_id: clientId,
            client_secret: clientSecret,
          },
        }),
        "Token",
      );
      const { token, expiresAt } = tokenSet(body);
      const users = ok(
        await http({
          method: "GET",
          url: "https://api.linkedin.com/rest/adAccountUsers?q=authenticatedUser",
          headers: {
            authorization: `Bearer ${token.accessToken}`,
            "linkedin-version": LINKEDIN_VERSION,
          },
        }),
        "Ad accounts",
      );
      const out: GrantedAccount[] = [];
      for (const e of Array.isArray(users.elements) ? users.elements : []) {
        const urn = str(rec(e).account);
        const id = urn?.split(":").pop();
        if (id) out.push({ provider: "LINKEDIN", id, name: null, token, expiresAt });
      }
      return out;
    },
    async refresh(_account, token) {
      if (!token.refreshToken) return null;
      const body = ok(
        await http({
          method: "POST",
          url: `${oauth}/accessToken`,
          form: {
            grant_type: "refresh_token",
            refresh_token: token.refreshToken,
            client_id: clientId,
            client_secret: clientSecret,
          },
        }),
        "Refresh",
      );
      return tokenSet(body, token);
    },
    async revoke(_account, token) {
      ok(
        await http({
          method: "POST",
          url: `${oauth}/revoke`,
          form: { token: token.accessToken, client_id: clientId, client_secret: clientSecret },
        }),
        "Revoke",
      );
    },
    async subscribe() {},
    async unsubscribe() {},
  };
}

/** TikTok: the advertiser accounts whose lead forms the app receives. Tokens do not expire. */
export function tiktokClient(s: ChannelAppSettings, http: HttpClient): ProviderClient {
  const appId = s.tiktok.appId ?? "";
  const secret = s.tiktok.appSecret ?? "";
  return {
    authorizeUrl(state, redirectUri) {
      return url("https://business-api.tiktok.com", "/portal/auth", {
        app_id: appId,
        state,
        redirect_uri: redirectUri,
      });
    },
    async exchange(code) {
      const body = ok(
        await http({
          method: "POST",
          url: `${TIKTOK_API}/oauth2/access_token/`,
          body: { app_id: appId, secret, auth_code: code },
        }),
        "Token",
      );
      const data = rec(body.data);
      if (Number(body.code ?? 0) !== 0)
        throw new IntegrationError("HTTP", `Token: ${str(body.message) ?? "refused"}`, 401);
      const token = { accessToken: str(data.access_token) ?? "" };
      const ids = Array.isArray(data.advertiser_ids) ? data.advertiser_ids : [];
      return ids.flatMap((v): GrantedAccount[] => {
        const id = str(v);
        return id ? [{ provider: "TIKTOK", id, name: null, token, expiresAt: null }] : [];
      });
    },
    async refresh() {
      return null;
    },
    async revoke(_account, token) {
      ok(
        await http({
          method: "POST",
          url: `${TIKTOK_API}/oauth2/revoke_token/`,
          body: { app_id: appId, secret, access_token: token.accessToken },
        }),
        "Revoke",
      );
    },
    // Lead webhooks are set once in the TikTok app's own settings, not per advertiser.
    async subscribe() {},
    async unsubscribe() {},
  };
}

/** The client for a provider on this server. */
export function providerClient(
  provider: OAuthProvider,
  s: ChannelAppSettings,
  http: HttpClient,
  now: () => Date = () => new Date(),
): ProviderClient {
  if (s.mode === "mock") return mockClient(provider, s, http, now);
  if (provider === "meta") return metaClient(s, http, now);
  if (provider === "linkedin") return linkedinClient(s, http, now);
  return tiktokClient(s, http);
}

/** Whether a failure means the provider refused the token (it expired or was revoked). */
export function isTokenRefusal(err: unknown): boolean {
  if (!(err instanceof IntegrationError)) return false;
  return (
    err.httpStatus === 401 ||
    err.httpStatus === 403 ||
    /OAuthException|expired|invalid_token/i.test(err.message)
  );
}
