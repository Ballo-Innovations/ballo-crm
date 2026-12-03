import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { ensureLeadSources } from "../runner";
import type { OAuthProvider } from "../webhooks/types";
import type { GrantedAccount, ProviderClient, TokenSet } from "./providers";
import {
  checkChannelTokens,
  completeChannelConnect,
  connectionToken,
  disconnectChannel,
  markConnectionNeedsAttention,
  openToken,
  releaseOrganisationChannels,
  sealToken,
  startChannelConnect,
  type ChannelConfig,
} from "./store";

// E13-05: the Connect flow (OAuth) for Meta, LinkedIn and TikTok stores the organisation's tokens
// (sealed) and can be disconnected; on disconnect or suspension tokens are revoked with the
// provider, deleted, subscriptions removed and the sources stopped; a token about to expire or
// refused marks the connection as needing attention and tells the admins once. The provider is
// a fake that records every call: no network.

const TAG = `chn${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const KEY = `${TAG}-leadgen-encryption-key-at-least-32-chars`;
const AT = new Date("2026-12-03T09:00:00.000Z");
const DAY = 86_400_000;

const CONFIG: ChannelConfig = {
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

const calls: string[] = [];
let grant: GrantedAccount[] = [];
let refreshTo: { token: TokenSet; expiresAt: Date | null } | null = null;

const fake = (): ProviderClient => ({
  authorizeUrl: (state, redirect) => `${redirect}?state=${encodeURIComponent(state)}&code=c1`,
  exchange: async () => {
    calls.push("exchange");
    return grant;
  },
  refresh: async (acc) => {
    calls.push(`refresh:${acc.id}`);
    return refreshTo;
  },
  revoke: async (acc) => {
    calls.push(`revoke:${acc.id}`);
  },
  subscribe: async (acc) => {
    calls.push(`subscribe:${acc.id}`);
  },
  unsubscribe: async (acc) => {
    calls.push(`unsubscribe:${acc.id}`);
  },
});
const deps = { config: CONFIG, client: (_p: OAuthProvider) => fake(), now: AT };

let a: TestOrg;
let b: TestOrg;
let adminA: SessionUser;
let adminA2: SessionUser;
let repA: SessionUser;
let adminB: SessionUser;

function account(
  provider: GrantedAccount["provider"],
  id: string,
  expiresAt: Date | null = null,
): GrantedAccount {
  return {
    provider,
    id: `${TAG}-${id}`,
    name: `${id} name`,
    token: { accessToken: `at-${id}`, refreshToken: `rt-${id}` },
    expiresAt,
  };
}

async function connect(actor: SessionUser, provider: OAuthProvider) {
  const { url, nonce } = startChannelConnect(actor, provider, deps);
  const state = new URL(url).searchParams.get("state");
  return completeChannelConnect(actor, { provider, code: "c1", state, nonce }, deps);
}

beforeAll(async () => {
  a = await createTestOrg(`${TAG}-a`);
  b = await createTestOrg(`${TAG}-b`);
  adminA = await a.user("admin", "ADMIN");
  adminA2 = await a.user("admin2", "ADMIN");
  repA = await a.user("rep", "REP");
  adminB = await b.user("admin", "ADMIN");
  await ensureLeadSources(a.db);
}, 120_000);

afterAll(async () => {
  await b?.remove();
  await a?.remove();
});

describe("connect", () => {
  it("stores each granted account with its token sealed, subscribes it and audits it", async () => {
    grant = [account("FACEBOOK", "page"), account("INSTAGRAM", "ig"), account("LINKEDIN", "stray")];
    calls.length = 0;
    const out = await connect(adminA, "meta");
    expect(out).toEqual({ connected: 2, taken: 0 });
    const rows = await a.db.channelConnection.findMany({ orderBy: { provider: "asc" } });
    // A LinkedIn account handed back by the Meta app is not Meta's: left out.
    expect(rows.map((r) => [r.provider, r.externalAccountId, r.status])).toEqual([
      ["FACEBOOK", `${TAG}-page`, "CONNECTED"],
      ["INSTAGRAM", `${TAG}-ig`, "CONNECTED"],
    ]);
    expect(rows[0]!.token).not.toContain("at-page");
    expect(openToken(rows[0]!, KEY)).toEqual({ accessToken: "at-page", refreshToken: "rt-page" });
    expect(openToken(rows[0]!, `${KEY}-other`)).toBeNull();
    expect(calls).toEqual(["exchange", `subscribe:${TAG}-page`, `subscribe:${TAG}-ig`]);
    const audit = await a.db.auditLog.findMany({ where: { entity: "ChannelConnection" } });
    expect(audit).toHaveLength(2);
    expect(JSON.stringify(audit)).not.toContain("at-page");
    expect((await connectionToken(a.id, "FACEBOOK", null, KEY))?.token.accessToken).toBe("at-page");
  });

  it("an account another organisation connected stays theirs", async () => {
    grant = [account("FACEBOOK", "page")];
    expect(await connect(adminB, "meta")).toEqual({ connected: 0, taken: 1 });
    expect(await b.db.channelConnection.count()).toBe(0);
  });

  it("refuses a state for another admin, a missing nonce, a REP, and no encryption key", async () => {
    const { url, nonce } = startChannelConnect(adminA, "meta", deps);
    const state = new URL(url).searchParams.get("state");
    await expect(
      completeChannelConnect(adminA2, { provider: "meta", code: "c1", state, nonce }, deps),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(
      completeChannelConnect(adminA, { provider: "meta", code: "c1", state, nonce: "other" }, deps),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(
      completeChannelConnect(adminA, { provider: "tiktok", code: "c1", state, nonce }, deps),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    expect(() => startChannelConnect(repA, "meta", deps)).toThrow();
    expect(() =>
      startChannelConnect(adminA, "meta", { ...deps, config: { ...CONFIG, key: undefined } }),
    ).toThrow(/LEADGEN_ENCRYPTION_KEY/);
    expect(() =>
      startChannelConnect(adminA, "meta", {
        ...deps,
        config: { ...CONFIG, settings: { ...CONFIG.settings, mode: "live" } },
      }),
    ).toThrow(/isn't set up/);
  });
});

describe("needing attention", () => {
  it("marks a refused connection once and tells every admin once", async () => {
    const row = await a.db.channelConnection.findFirstOrThrow({ where: { provider: "INSTAGRAM" } });
    expect(await markConnectionNeedsAttention(a.id, row.id, "REFUSED")).toBe(true);
    expect(await markConnectionNeedsAttention(a.id, row.id, "REFUSED")).toBe(false);
    const notes = await a.db.notification.findMany({ where: { kind: "CHANNEL_NEEDS_ATTENTION" } });
    expect(notes.map((n) => n.userId).sort()).toEqual([adminA.id, adminA2.id].sort());
    expect(notes.every((n) => n.href === "/settings?tab=integrations")).toBe(true);
    // Another organisation's id does not reach this row.
    expect(await markConnectionNeedsAttention(b.id, row.id, "REFUSED")).toBe(false);
  });

  it("the token check renews what it can and flags the rest once", async () => {
    const soon = new Date(AT.getTime() + 2 * DAY);
    const later = new Date(AT.getTime() + 60 * DAY);
    const mk = (id: string) =>
      a.db.channelConnection.create({
        data: {
          provider: "LINKEDIN",
          externalAccountId: `${TAG}-${id}`,
          token: sealToken(
            a.id,
            "LINKEDIN",
            `${TAG}-${id}`,
            { accessToken: id, refreshToken: "r" },
            KEY,
          ),
          tokenExpiresAt: soon,
        },
      });
    const renewable = await mk("renew");
    const stuck = await mk("stuck");
    await a.db.notification.deleteMany({ where: { kind: "CHANNEL_NEEDS_ATTENTION" } });

    let first = true;
    const client = () => ({
      ...fake(),
      refresh: async (acc: { id: string }) => {
        calls.push(`refresh:${acc.id}`);
        if (acc.id !== renewable.externalAccountId) return null;
        if (!first) return null;
        first = false;
        return { token: { accessToken: "fresh", refreshToken: "r2" }, expiresAt: later };
      },
    });
    const run = () => checkChannelTokens({ ...deps, client, organisationIds: [a.id] });
    expect(await run()).toEqual({ refreshed: 1, flagged: 1 });
    const renewed = await a.db.channelConnection.findUniqueOrThrow({ where: { id: renewable.id } });
    expect(renewed.tokenExpiresAt).toEqual(later);
    expect(openToken(renewed, KEY)?.accessToken).toBe("fresh");
    expect(
      (await a.db.channelConnection.findUniqueOrThrow({ where: { id: stuck.id } })).status,
    ).toBe("NEEDS_ATTENTION");
    expect(await run()).toEqual({ refreshed: 0, flagged: 0 });
    expect(await a.db.notification.count({ where: { kind: "CHANNEL_NEEDS_ATTENTION" } })).toBe(2);
    await a.db.channelConnection.deleteMany({ where: { provider: "LINKEDIN" } });
  });
});

describe("disconnect and suspension", () => {
  it("disconnect revokes, unsubscribes, deletes the token and stops the sources no account serves", async () => {
    await a.db.leadSource.updateMany({
      where: { key: { in: ["facebook-messenger", "instagram-dm", "meta-comments"] } },
      data: { enabled: true },
    });
    const ig = await a.db.channelConnection.findFirstOrThrow({ where: { provider: "INSTAGRAM" } });
    calls.length = 0;
    await expect(disconnectChannel(adminB, { id: ig.id }, deps)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    await expect(disconnectChannel(repA, { id: ig.id }, deps)).rejects.toThrow();
    expect(await disconnectChannel(adminA, { id: ig.id }, deps)).toEqual({ removed: 1 });
    expect(calls).toEqual([`unsubscribe:${TAG}-ig`, `revoke:${TAG}-ig`]);
    expect(await a.db.channelConnection.count({ where: { id: ig.id } })).toBe(0);
    const sources = await a.db.leadSource.findMany({
      where: { key: { in: ["facebook-messenger", "instagram-dm", "meta-comments"] } },
      select: { key: true, enabled: true },
      orderBy: { key: "asc" },
    });
    // The page still serves Messenger and comments; Instagram DMs had only the Instagram account.
    expect(sources).toEqual([
      { key: "facebook-messenger", enabled: true },
      { key: "instagram-dm", enabled: false },
      { key: "meta-comments", enabled: true },
    ]);
    expect(
      await a.db.auditLog.count({ where: { entity: "ChannelConnection", action: "DELETE" } }),
    ).toBe(1);
  });

  it("suspension releases every connection, even when the organisation may no longer write", async () => {
    await db.organisation.update({
      where: { id: a.id },
      data: { status: "SUSPENDED", suspendedFrom: "ACTIVE" },
    });
    calls.length = 0;
    expect(await releaseOrganisationChannels(a.id, { reason: "SUSPENDED" }, deps)).toBe(1);
    expect(calls).toEqual([`unsubscribe:${TAG}-page`, `revoke:${TAG}-page`]);
    expect(await db.channelConnection.count({ where: { organisationId: a.id } })).toBe(0);
    expect(
      await db.leadSource.count({
        where: { organisationId: a.id, key: "facebook-messenger", enabled: true },
      }),
    ).toBe(0);
    await db.organisation.update({
      where: { id: a.id },
      data: { status: "ACTIVE", suspendedFrom: null },
    });
    // The page is free again: B can connect it now.
    grant = [account("FACEBOOK", "page")];
    expect(await connect(adminB, "meta")).toEqual({ connected: 1, taken: 0 });
  });
});
