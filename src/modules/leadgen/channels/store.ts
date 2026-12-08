// leadgen module - connecting channel accounts (E13-05): the database side. An organisation's
// admin connects its Meta pages, Instagram and WhatsApp accounts, LinkedIn ad accounts and TikTok
// advertisers (OAuth); the tokens are stored sealed with LEADGEN_ENCRYPTION_KEY in
// ChannelConnection, whose account id routes the platform apps' webhooks (spec section 7).
//
// Releasing (disconnect, suspension) revokes the grant with the provider where its API allows,
// removes the webhook subscription, deletes the row with its token and stops the sources that
// read that kind of account. It goes through the platform client with an explicit organisation
// filter, because it must work for an organisation that may no longer write (suspended, or
// read-only after its trial): taking access away is always allowed.

import "server-only";

import type { ChannelProvider, Prisma } from "@prisma/client";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { getEnv, getLeadWebhookEnv } from "@/lib/env";
import { AppError } from "@/lib/errors";
import { assertCan } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";
import { parseInput } from "@/lib/validation";
import { createFetchHttpClient } from "@/modules/integrations/http";
import { toJson } from "@/modules/integrations/log";
import { toFailure } from "@/modules/integrations/service";
import type { HttpClient } from "@/modules/integrations/types";
import { openValue, sealValue } from "@/modules/integrations/webhook-secrets/service";
import { createNotifications } from "@/modules/notifications/mutations";

import { channelTokenContext } from "../webhooks/service";
import {
  connectionIdSchema,
  OAUTH_PROVIDER_LABEL,
  OAUTH_PROVIDERS,
  type ChannelProviderView,
  type OAuthProvider,
} from "../webhooks/types";
import {
  OAUTH_ACCOUNT_PROVIDERS,
  oauthProviderOf,
  providerAvailable,
  providerClient,
  SOURCES_OF_PROVIDER,
  type ChannelAppSettings,
  type GrantedAccount,
  type ProviderClient,
  type TokenSet,
} from "./providers";
import {
  newNonce,
  OAUTH_STATE_TTL_SECONDS,
  signOAuthState,
  tokenExpiring,
  verifyOAuthState,
} from "./service";

/** The IntegrationLog adapter name of connection calls (connect, revoke, refresh). */
export const CHANNEL_LOG_ADAPTER = "CHANNEL";

const DEFAULT_GRAPH_URL = "https://graph.facebook.com/v21.0";

/** Everything the channel code takes from the environment. */
export type ChannelConfig = {
  settings: ChannelAppSettings;
  /** LEADGEN_ENCRYPTION_KEY: without it nothing can be connected. */
  key: string | undefined;
  /** Signs the OAuth state (AUTH_SECRET). */
  stateSecret: string;
  /** The app's own address, for the OAuth redirect. */
  appUrl: string;
};

export function channelConfig(): ChannelConfig {
  const env = getEnv();
  return {
    settings: {
      mode: env.INTEGRATION_MODE,
      integrationsUrl: env.INTEGRATIONS_URL,
      meta: {
        appId: env.META_APP_ID,
        appSecret: env.META_APP_SECRET,
        graphUrl: env.META_GRAPH_URL ?? DEFAULT_GRAPH_URL,
      },
      linkedin: { clientId: env.LINKEDIN_CLIENT_ID, clientSecret: env.LINKEDIN_CLIENT_SECRET },
      tiktok: { appId: env.TIKTOK_APP_ID, appSecret: env.TIKTOK_APP_SECRET },
    },
    key: env.LEADGEN_ENCRYPTION_KEY,
    stateSecret: env.AUTH_SECRET,
    appUrl: env.NEXTAUTH_URL.replace(/\/+$/, ""),
  };
}

/** Replaceable parts, for tests. */
export type ChannelDeps = {
  config?: ChannelConfig;
  http?: HttpClient;
  /** The provider client; by default the one for the configured mode. */
  client?: (provider: OAuthProvider) => ProviderClient;
  now?: Date;
};

function resolve(deps: ChannelDeps) {
  const config = deps.config ?? channelConfig();
  const http = deps.http ?? createFetchHttpClient();
  const now = deps.now ?? new Date();
  const client =
    deps.client ?? ((p: OAuthProvider) => providerClient(p, config.settings, http, () => now));
  return { config, client, now };
}

/**
 * Settings, Integrations on the app's public address (behind the proxy a request URL is the
 * internal http one); `fallbackOrigin` when the environment cannot be read.
 */
export function channelSettingsUrl(fallbackOrigin: string): URL {
  let base = fallbackOrigin;
  try {
    base = channelConfig().appUrl;
  } catch {
    // keep the request's own origin
  }
  return new URL("/settings?tab=integrations", base);
}

export function redirectUri(appUrl: string, provider: OAuthProvider): string {
  return `${appUrl}/channels/${provider}/callback`;
}

export function sealToken(
  organisationId: string,
  provider: ChannelProvider,
  accountId: string,
  token: TokenSet,
  key: string,
): string {
  return sealValue(
    JSON.stringify(token),
    key,
    channelTokenContext(organisationId, provider, accountId),
  );
}

/** The stored token, or null when there is none or it cannot be read. */
export function openToken(
  row: {
    organisationId: string;
    provider: ChannelProvider;
    externalAccountId: string;
    token: string | null;
  },
  key: string | undefined,
): TokenSet | null {
  if (!row.token || !key) return null;
  const clear = openValue(
    row.token,
    key,
    channelTokenContext(row.organisationId, row.provider, row.externalAccountId),
  );
  if (!clear) return null;
  try {
    const v = JSON.parse(clear) as TokenSet;
    return typeof v.accessToken === "string" ? v : null;
  } catch {
    return null;
  }
}

async function logChannel(
  organisationId: string,
  status: "OK" | "FAILED",
  payload: Record<string, unknown>,
): Promise<void> {
  try {
    await tenantDb(organisationId).integrationLog.create({
      data: { adapter: CHANNEL_LOG_ADAPTER, direction: "OUT", status, payload: toJson(payload) },
    });
  } catch {
    // The log is best effort.
  }
}

/** Runs a provider call, logs it, and never throws: releasing must finish whatever it answers. */
async function attempt(
  organisationId: string,
  op: string,
  account: { provider: ChannelProvider; id: string },
  fn: () => Promise<unknown>,
): Promise<boolean> {
  try {
    await fn();
    await logChannel(organisationId, "OK", { op, account: account.id, provider: account.provider });
    return true;
  } catch (err) {
    await logChannel(organisationId, "FAILED", {
      op,
      account: account.id,
      provider: account.provider,
      error: toFailure(err),
    });
    return false;
  }
}

/** Refuses with a message the Integrations tab shows when the provider cannot be connected. */
function assertConnectable(provider: OAuthProvider, config: ChannelConfig): string {
  if (!config.key) {
    throw new AppError(
      "VALIDATION",
      "Channels can't be connected on this server yet. Ask the platform team to set LEADGEN_ENCRYPTION_KEY.",
    );
  }
  if (!providerAvailable(provider, config.settings)) {
    throw new AppError(
      "VALIDATION",
      `${OAUTH_PROVIDER_LABEL[provider]} isn't set up on this server yet. Ask the platform team to add its app credentials.`,
    );
  }
  return config.key;
}

/**
 * Starts connecting a provider (ADMIN only): the address to send the browser to, and the nonce
 * the route keeps in a cookie so the callback must come back to the same browser.
 */
export function startChannelConnect(
  actor: SessionUser,
  provider: OAuthProvider,
  deps: ChannelDeps = {},
): { url: string; nonce: string } {
  assertCan(actor, "admin.manage");
  const { config, client, now } = resolve(deps);
  assertConnectable(provider, config);
  const nonce = newNonce();
  const state = signOAuthState(
    {
      organisationId: actor.organisationId,
      userId: actor.id,
      provider,
      nonce,
      expires: Math.floor(now.getTime() / 1000) + OAUTH_STATE_TTL_SECONDS,
    },
    config.stateSecret,
  );
  return { url: client(provider).authorizeUrl(state, redirectUri(config.appUrl, provider)), nonce };
}

export type ConnectResult = {
  connected: number;
  /** Accounts another organisation has already connected: an account belongs to one only. */
  taken: number;
};

/**
 * Finishes connecting (the provider's callback). The state must be ours, unexpired, for this
 * admin and organisation, and match the browser's nonce. Each granted account is stored with
 * its sealed token and subscribed to the app's webhooks. Audited without the token.
 */
export async function completeChannelConnect(
  actor: SessionUser,
  input: {
    provider: OAuthProvider;
    code: string | null;
    state: string | null;
    nonce: string | null;
  },
  deps: ChannelDeps = {},
): Promise<ConnectResult> {
  assertCan(actor, "admin.manage");
  const { config, client, now } = resolve(deps);
  const key = assertConnectable(input.provider, config);
  const state = verifyOAuthState(input.state, config.stateSecret, Math.floor(now.getTime() / 1000));
  if (
    !state ||
    !input.code ||
    !input.nonce ||
    state.nonce !== input.nonce ||
    state.provider !== input.provider ||
    state.userId !== actor.id ||
    state.organisationId !== actor.organisationId
  ) {
    throw new AppError(
      "VALIDATION",
      "That connection request has expired. Start again from Settings.",
    );
  }
  const organisationId = actor.organisationId;
  const provider = client(input.provider);
  let accounts: GrantedAccount[];
  try {
    accounts = await provider.exchange(input.code, redirectUri(config.appUrl, input.provider));
  } catch (err) {
    await logChannel(organisationId, "FAILED", {
      op: "connect",
      provider: input.provider,
      error: toFailure(err),
    });
    throw new AppError("VALIDATION", "The provider didn't confirm the connection. Try again.");
  }
  const allowed = new Set(OAUTH_ACCOUNT_PROVIDERS[input.provider]);
  const result: ConnectResult = { connected: 0, taken: 0 };
  for (const account of accounts.filter((a) => allowed.has(a.provider))) {
    const where = {
      provider_externalAccountId: { provider: account.provider, externalAccountId: account.id },
    };
    // A platform lookup: the account id is unique across every organisation.
    const owner = await db.channelConnection.findUnique({
      where,
      select: { organisationId: true },
    });
    if (owner && owner.organisationId !== organisationId) {
      result.taken += 1;
      continue;
    }
    const data = {
      label: account.name,
      token: sealToken(organisationId, account.provider, account.id, account.token, key),
      tokenExpiresAt: account.expiresAt,
      status: "CONNECTED" as const,
      connectedById: actor.id,
    };
    const tdb = tenantDb(organisationId);
    await withAudit(
      {
        actor,
        entity: "ChannelConnection",
        entityId: (c: { id: string }) => c.id,
        action: owner ? "UPDATE" : "CREATE",
        after: (c: { provider: string; externalAccountId: string; label: string | null }) => ({
          provider: c.provider,
          externalAccountId: c.externalAccountId,
          label: c.label,
        }),
      },
      () =>
        owner
          ? tdb.channelConnection.update({ where, data })
          : tdb.channelConnection.create({
              data: { provider: account.provider, externalAccountId: account.id, ...data },
            }),
    );
    await attempt(organisationId, "subscribe", account, () =>
      provider.subscribe(account, account.token),
    );
    result.connected += 1;
  }
  await logChannel(organisationId, "OK", {
    op: "connect",
    provider: input.provider,
    summary: `${result.connected} account${result.connected === 1 ? "" : "s"} connected`,
  });
  return result;
}

type ConnectionRow = {
  id: string;
  organisationId: string;
  provider: ChannelProvider;
  externalAccountId: string;
  label: string | null;
  token: string | null;
};

const ROW = {
  id: true,
  organisationId: true,
  provider: true,
  externalAccountId: true,
  label: true,
  token: true,
} as const;

/**
 * Lets go of connections: unsubscribe and revoke with the provider (best effort, logged), delete
 * the rows with their tokens, and switch off the sources that no remaining connection serves.
 */
async function release(
  organisationId: string,
  rows: readonly ConnectionRow[],
  opts: { actor: SessionUser | null; reason: string },
  deps: ChannelDeps,
): Promise<number> {
  if (!rows.length) return 0;
  const { config, client } = resolve(deps);
  for (const row of rows) {
    const app = oauthProviderOf(row.provider);
    const token = openToken(row, config.key);
    const account = { provider: row.provider, id: row.externalAccountId };
    if (app && token) {
      const c = client(app);
      await attempt(organisationId, "unsubscribe", account, () => c.unsubscribe(account, token));
      await attempt(organisationId, "revoke", account, () => c.revoke(account, token));
    }
    await db.channelConnection.deleteMany({ where: { id: row.id, organisationId } });
    await tenantDb(organisationId).auditLog.create({
      data: {
        actorId: opts.actor?.id ?? null,
        entity: "ChannelConnection",
        entityId: row.id,
        action: "DELETE",
        before: {
          provider: row.provider,
          externalAccountId: row.externalAccountId,
          label: row.label,
          reason: opts.reason,
        },
      },
    });
  }
  const left = new Set(
    (
      await db.channelConnection.findMany({ where: { organisationId }, select: { provider: true } })
    ).map((r) => r.provider),
  );
  const served = new Set([...left].flatMap((p) => SOURCES_OF_PROVIDER[p] ?? []));
  const stop = [...new Set(rows.flatMap((r) => SOURCES_OF_PROVIDER[r.provider] ?? []))].filter(
    (k) => !served.has(k),
  );
  if (stop.length) {
    await db.leadSource.updateMany({
      where: { organisationId, key: { in: stop }, enabled: true },
      data: { enabled: false, lastStatus: "DISCONNECTED" },
    });
  }
  return rows.length;
}

/** Disconnects one account (ADMIN only): revoked where possible, token deleted, sources stopped. */
export async function disconnectChannel(
  actor: SessionUser,
  raw: unknown,
  deps: ChannelDeps = {},
): Promise<{ removed: number }> {
  assertCan(actor, "admin.manage");
  const { id } = parseInput(connectionIdSchema, raw);
  const row = await tenantDb(actor.organisationId).channelConnection.findFirst({
    where: { id },
    select: ROW,
  });
  if (!row) throw new AppError("NOT_FOUND", "That connection isn't available.");
  return {
    removed: await release(actor.organisationId, [row], { actor, reason: "DISCONNECTED" }, deps),
  };
}

/**
 * Releases every connection of an organisation that is suspended or closed (E12-14): its tokens
 * are revoked and deleted, its subscriptions removed and its channel sources stopped. Never
 * throws: the suspension has already happened.
 */
export async function releaseOrganisationChannels(
  organisationId: string,
  opts: { actor?: SessionUser | null; reason: "SUSPENDED" | "CLOSED" },
  deps: ChannelDeps = {},
): Promise<number> {
  try {
    const rows = await db.channelConnection.findMany({ where: { organisationId }, select: ROW });
    return await release(
      organisationId,
      rows,
      { actor: opts.actor ?? null, reason: opts.reason },
      deps,
    );
  } catch (err) {
    process.stderr.write(`[channels] release failed for ${organisationId}: ${String(err)}\n`);
    return 0;
  }
}

/**
 * Marks a connection as needing attention (its token is about to expire or was refused) and
 * tells the organisation's admins, once: only the change from CONNECTED notifies, so a token
 * refused again and again sends one notification until an admin reconnects it.
 */
export async function markConnectionNeedsAttention(
  organisationId: string,
  connectionId: string,
  why: "EXPIRING" | "REFUSED",
): Promise<boolean> {
  const changed = await db.channelConnection.updateMany({
    where: { id: connectionId, organisationId, status: "CONNECTED" },
    data: { status: "NEEDS_ATTENTION" },
  });
  if (!changed.count) return false;
  const row = await db.channelConnection.findFirst({
    where: { id: connectionId, organisationId },
    select: { provider: true, label: true, externalAccountId: true },
  });
  const admins = await db.membership.findMany({
    where: { organisationId, role: "ADMIN", active: true },
    select: { userId: true },
  });
  const name = row?.label ?? row?.externalAccountId ?? "A channel";
  const title = `${name} needs reconnecting`;
  const body =
    why === "EXPIRING"
      ? `Its ${row?.provider.toLowerCase() ?? ""} access expires soon. Reconnect it in Settings, Integrations, or its leads stop arriving.`
      : `The ${row?.provider.toLowerCase() ?? ""} account refused our access. Reconnect it in Settings, Integrations, or its leads stop arriving.`;
  await createNotifications(
    organisationId,
    admins.map((a) => ({
      userId: a.userId,
      kind: "CHANNEL_NEEDS_ATTENTION" as const,
      title,
      body,
      href: "/settings?tab=integrations",
    })),
    null,
  );
  return true;
}

/**
 * The tick's token check, for every organisation: a token that expires within the warning
 * window is refreshed where the provider allows; one that cannot be is marked as needing
 * attention (admins told once). Never throws.
 */
export async function checkChannelTokens(
  deps: ChannelDeps & { organisationIds?: readonly string[] } = {},
): Promise<{ refreshed: number; flagged: number }> {
  const out = { refreshed: 0, flagged: 0 };
  try {
    const { config, client, now } = resolve(deps);
    const soon = new Date(now.getTime() + 7 * 86_400_000);
    const rows = await db.channelConnection.findMany({
      where: {
        status: "CONNECTED",
        tokenExpiresAt: { lte: soon },
        organisation: { status: { not: "SUSPENDED" } },
        ...(deps.organisationIds ? { organisationId: { in: [...deps.organisationIds] } } : {}),
      },
      select: { ...ROW, tokenExpiresAt: true },
    });
    for (const row of rows) {
      if (!tokenExpiring(row.tokenExpiresAt, now)) continue;
      const app = oauthProviderOf(row.provider);
      const token = openToken(row, config.key);
      const account = { provider: row.provider, id: row.externalAccountId };
      let fresh: Awaited<ReturnType<ProviderClient["refresh"]>> = null;
      if (app && token && config.key) {
        try {
          fresh = await client(app).refresh(account, token);
        } catch (err) {
          await logChannel(row.organisationId, "FAILED", {
            op: "refresh",
            account: row.externalAccountId,
            error: toFailure(err),
          });
        }
      }
      if (fresh && config.key && !tokenExpiring(fresh.expiresAt, now)) {
        await db.channelConnection.updateMany({
          where: { id: row.id, organisationId: row.organisationId },
          data: {
            token: sealToken(
              row.organisationId,
              row.provider,
              row.externalAccountId,
              fresh.token,
              config.key,
            ),
            tokenExpiresAt: fresh.expiresAt,
          },
        });
        await logChannel(row.organisationId, "OK", {
          op: "refresh",
          account: row.externalAccountId,
        });
        out.refreshed += 1;
      } else if (await markConnectionNeedsAttention(row.organisationId, row.id, "EXPIRING")) {
        out.flagged += 1;
      }
    }
  } catch (err) {
    process.stderr.write(`[channels] token check failed: ${String(err)}\n`);
  }
  return out;
}

/**
 * The organisation's connection for an account kind (a given account, or its first), with its
 * token in clear; null when it has none that can be used.
 */
export async function connectionToken(
  organisationId: string,
  provider: ChannelProvider,
  externalAccountId?: string | null,
  // Only the key: a source reading its token must not fail on an unrelated variable (OAuth).
  key: string | undefined = getLeadWebhookEnv().LEADGEN_ENCRYPTION_KEY,
): Promise<{ id: string; externalAccountId: string; token: TokenSet } | null> {
  const where: Prisma.ChannelConnectionWhereInput = {
    provider,
    status: { not: "DISCONNECTED" },
    ...(externalAccountId ? { externalAccountId } : {}),
  };
  const row = await tenantDb(organisationId).channelConnection.findFirst({
    where,
    select: ROW,
    orderBy: { createdAt: "asc" },
  });
  if (!row) return null;
  const token = openToken(row, key);
  return token ? { id: row.id, externalAccountId: row.externalAccountId, token } : null;
}

/** Settings, Integrations: each OAuth provider, whether it can be connected, and its accounts. */
export async function listChannelProviders(
  organisationId: string,
  config: ChannelConfig,
): Promise<ChannelProviderView[]> {
  const rows = await tenantDb(organisationId).channelConnection.findMany({
    select: {
      id: true,
      provider: true,
      externalAccountId: true,
      label: true,
      status: true,
      tokenExpiresAt: true,
      createdAt: true,
    },
    orderBy: { createdAt: "asc" },
  });
  return OAUTH_PROVIDERS.map((p) => ({
    provider: p,
    label: OAUTH_PROVIDER_LABEL[p],
    available: !!config.key && providerAvailable(p, config.settings),
    connections: rows.filter((r) => OAUTH_ACCOUNT_PROVIDERS[p].includes(r.provider)),
  }));
}
