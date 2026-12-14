// mailsync module - writes (E17-05): connecting a user's own mailbox and calendar, the sync
// that copies mail and meetings with known people onto their records, taking an item back out,
// and disconnecting. Every read and write goes through tenantDb for one organisation (ADR-005).
// Tokens are sealed with LEADGEN_ENCRYPTION_KEY for their row and never logged or audited.

import "server-only";

import {
  EngagementType,
  LeadChannel,
  LeadStatus,
  MailboxProvider,
  MailboxStatus,
  MessageDirection,
  SyncedItemKind,
} from "@prisma/client";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { db as platformDb } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { AppError } from "@/lib/errors";
import { assertCan, assertRole } from "@/lib/rbac";
import { tenantDb, type TenantClient } from "@/lib/tenant-db";
import { parseInput } from "@/lib/validation";
import { recomputeAccountEngagementScore } from "@/modules/engagement/mutations";
import { createFetchHttpClient } from "@/modules/integrations/http";
import { IntegrationError } from "@/modules/integrations/service";
import type { HttpClient } from "@/modules/integrations/types";
import { openValue, sealValue } from "@/modules/integrations/webhook-secrets/service";

import {
  connectorFor,
  providerAvailable,
  type MailboxAppSettings,
  type MailboxConnector,
  type TokenSet,
} from "./connector";
import {
  PROVIDER_LABEL,
  STATE_TTL_SECONDS,
  internalOf,
  mailDirection,
  mailDraft,
  mailSkip,
  matchKnown,
  meetingDraft,
  meetingOutsiders,
  meetingSkip,
  newNonce,
  normaliseAddress,
  outsiders,
  signState,
  syncDue,
  syncWindow,
  tokenContext,
  tokenStale,
  verifyState,
  type Known,
  type MailboxProviderKey,
  type TimelineDraft,
} from "./service";
import { bounceOf } from "./sending";
import {
  disconnectSchema,
  fullBodySchema,
  itemSchema,
  mailboxOptionsSchema,
  type SyncResult,
} from "./types";

/** The IntegrationLog adapter name of mailbox calls. */
export const MAILBOX_LOG_ADAPTER = "MAILBOX";

export const PROVIDER_OF: Record<MailboxProviderKey, MailboxProvider> = {
  google: MailboxProvider.GOOGLE,
  microsoft: MailboxProvider.MICROSOFT,
};
export const KEY_OF: Record<MailboxProvider, MailboxProviderKey> = {
  GOOGLE: "google",
  MICROSOFT: "microsoft",
};

/** A lead a person is working: mail with them belongs on it. */
const OPEN_LEADS = [
  LeadStatus.NEW,
  LeadStatus.CONTACTED,
  LeadStatus.QUALIFIED,
  LeadStatus.NURTURE,
] as const;

export type MailboxConfig = {
  settings: MailboxAppSettings;
  /** LEADGEN_ENCRYPTION_KEY: without it nothing can be connected. */
  key: string | undefined;
  /** Signs the connect flow's state (AUTH_SECRET). */
  stateSecret: string;
  appUrl: string;
};

export function mailboxConfig(): MailboxConfig {
  const env = getEnv();
  return {
    settings: {
      mode: env.INTEGRATION_MODE,
      appEnv: env.APP_ENV,
      google: {
        clientId: env.GOOGLE_OAUTH_CLIENT_ID,
        clientSecret: env.GOOGLE_OAUTH_CLIENT_SECRET,
      },
      microsoft: {
        clientId: env.MICROSOFT_OAUTH_CLIENT_ID,
        clientSecret: env.MICROSOFT_OAUTH_CLIENT_SECRET,
      },
    },
    key: env.LEADGEN_ENCRYPTION_KEY,
    stateSecret: env.AUTH_SECRET,
    appUrl: env.NEXTAUTH_URL.replace(/\/+$/, ""),
  };
}

/** Replaceable parts, for tests. */
export type MailboxDeps = {
  config?: MailboxConfig;
  http?: HttpClient;
  client?: (provider: MailboxProviderKey) => MailboxConnector;
  now?: Date;
};

export function resolve(deps: MailboxDeps) {
  const config = deps.config ?? mailboxConfig();
  const http = deps.http ?? createFetchHttpClient();
  const now = deps.now ?? new Date();
  const client =
    deps.client ?? ((p: MailboxProviderKey) => connectorFor(p, config.settings, http, () => now));
  return { config, client, now };
}

export const redirectUri = (appUrl: string, provider: MailboxProviderKey): string =>
  `${appUrl}/mailbox/${provider}/callback`;

/** A failure in words for the person, never the provider's raw text or a token. */
export function problemText(err: unknown, provider: MailboxProviderKey): string {
  const status = err instanceof IntegrationError ? err.httpStatus : undefined;
  if (status === 400 || status === 401 || status === 403) {
    return `${PROVIDER_LABEL[provider]} no longer lets us read this mailbox. Connect it again.`;
  }
  return `${PROVIDER_LABEL[provider]} didn't answer. We will try again shortly.`;
}

async function log(
  db: TenantClient,
  status: "OK" | "FAILED",
  payload: Record<string, string | number | boolean | null>,
) {
  await db.integrationLog
    .create({ data: { adapter: MAILBOX_LOG_ADAPTER, direction: "IN", status, payload } })
    .catch(() => null);
}

// ---------- Connecting ----------

/** Step one: where to send the user's browser, and the nonce for its cookie. */
export function startMailboxConnect(
  user: SessionUser,
  provider: MailboxProviderKey,
  deps: MailboxDeps = {},
): { url: string; nonce: string } {
  assertCan(user, "engagement.log");
  const { config, client, now } = resolve(deps);
  if (!config.key) {
    throw new AppError("VALIDATION", "Mailboxes can't be connected on this server yet.");
  }
  if (!providerAvailable(provider, config.settings)) {
    throw new AppError(
      "VALIDATION",
      `${PROVIDER_LABEL[provider]} mailboxes can't be connected on this server yet.`,
    );
  }
  const nonce = newNonce();
  const state = signState(
    {
      organisationId: user.organisationId,
      userId: user.id,
      provider,
      nonce,
      expires: Math.floor(now.getTime() / 1000) + STATE_TTL_SECONDS,
    },
    config.stateSecret,
  );
  return {
    url: client(provider).authorizeUrl(state, redirectUri(config.appUrl, provider), user.email),
    nonce,
  };
}

/** Step two: the provider sent the user back. Stores the sealed tokens and reads the mailbox. */
export async function completeMailboxConnect(
  user: SessionUser,
  input: {
    provider: MailboxProviderKey;
    code: string | null;
    state: string | null;
    nonce: string | null;
  },
  deps: MailboxDeps = {},
): Promise<{ connectionId: string; address: string; sync: SyncResult }> {
  assertCan(user, "engagement.log");
  const { config, client, now } = resolve(deps);
  const state = verifyState(input.state, config.stateSecret, Math.floor(now.getTime() / 1000));
  if (
    !state ||
    !input.code ||
    !input.nonce ||
    state.nonce !== input.nonce ||
    state.userId !== user.id ||
    state.organisationId !== user.organisationId ||
    state.provider !== input.provider
  ) {
    throw new AppError("VALIDATION", "That connection attempt has expired. Start again.");
  }
  const key = config.key;
  if (!key) throw new AppError("VALIDATION", "Mailboxes can't be connected on this server yet.");

  let grant;
  try {
    grant = await client(input.provider).exchange(
      input.code,
      redirectUri(config.appUrl, input.provider),
    );
  } catch {
    throw new AppError(
      "VALIDATION",
      `${PROVIDER_LABEL[input.provider]} did not grant access. Try again.`,
    );
  }
  const db = tenantDb(user.organisationId);
  const provider = PROVIDER_OF[input.provider];
  const context = tokenContext(user.organisationId, user.id, provider);
  const data = {
    address: grant.address,
    accessTokenEnc: sealValue(grant.token.accessToken, key, context),
    refreshTokenEnc: grant.token.refreshToken
      ? sealValue(grant.token.refreshToken, key, context)
      : null,
    tokenExpiresAt: grant.token.expiresAt,
    scopes: grant.scopes,
    status: MailboxStatus.ACTIVE,
    lastError: null,
  };
  const before = await db.mailboxConnection.findFirst({
    where: { userId: user.id, provider },
    select: { id: true, address: true, status: true },
  });
  const saved = await withAudit(
    {
      actor: user,
      entity: "MailboxConnection",
      entityId: (r: { id: string }) => r.id,
      action: before ? "UPDATE" : "CREATE",
      before: before ? { address: before.address, status: before.status } : null,
      after: { provider, address: grant.address, status: MailboxStatus.ACTIVE },
    },
    () =>
      before
        ? db.mailboxConnection.update({
            where: { id: before.id },
            // Another mailbox than before starts its reading afresh.
            data: before.address === grant.address ? data : { ...data, syncedTo: null },
            select: { id: true },
          })
        : db.mailboxConnection.create({
            data: { ...data, userId: user.id, provider },
            select: { id: true },
          }),
  );
  const sync = await syncMailbox(user.organisationId, saved.id, deps);
  return { connectionId: saved.id, address: grant.address, sync };
}

// ---------- The sync ----------

type Connection = {
  id: string;
  userId: string;
  provider: MailboxProvider;
  address: string;
  accessTokenEnc: string;
  refreshTokenEnc: string | null;
  tokenExpiresAt: Date | null;
  syncMail: boolean;
  syncCalendar: boolean;
  syncedTo: Date | null;
};

/** A usable access token, renewed and stored again when it is about to run out. */
export async function accessToken(
  db: TenantClient,
  organisationId: string,
  conn: Connection,
  connector: MailboxConnector,
  key: string,
  now: Date,
): Promise<string> {
  const context = tokenContext(organisationId, conn.userId, conn.provider);
  const access = conn.accessTokenEnc ? openValue(conn.accessTokenEnc, key, context) : null;
  const refresh = conn.refreshTokenEnc ? openValue(conn.refreshTokenEnc, key, context) : null;
  if (access && !tokenStale(conn.tokenExpiresAt, now)) return access;
  if (!refresh) {
    if (access) return access;
    throw new IntegrationError("HTTP", "No token.", 401);
  }
  const next: TokenSet = await connector.refresh(refresh);
  await db.mailboxConnection.update({
    where: { id: conn.id },
    data: {
      accessTokenEnc: sealValue(next.accessToken, key, context),
      refreshTokenEnc: sealValue(next.refreshToken ?? refresh, key, context),
      tokenExpiresAt: next.expiresAt,
    },
    select: { id: true },
  });
  return next.accessToken;
}

/** Mock only: a few addresses the organisation knows, so the sample mailbox is about them. */
async function mockHints(db: TenantClient, userId: string): Promise<string[]> {
  const [own, any, lead] = await Promise.all([
    db.contact.findMany({
      where: { email: { not: null }, account: { ownerId: userId } },
      select: { email: true },
      orderBy: { id: "asc" },
      take: 2,
    }),
    db.contact.findMany({
      where: { email: { not: null } },
      select: { email: true },
      orderBy: { id: "asc" },
      take: 2,
    }),
    db.lead.findFirst({
      where: { email: { not: null }, status: { in: [...OPEN_LEADS] } },
      select: { email: true },
      orderBy: { createdAt: "desc" },
    }),
  ]);
  const contacts = (own.length ? own : any).map((c) => c.email);
  return [...contacts, lead?.email].flatMap((e) => {
    const a = normaliseAddress(e);
    return a ? [a] : [];
  });
}

/** The contacts and open leads behind a set of addresses. A contact wins over a lead. */
async function knownPeople(db: TenantClient, addresses: string[]): Promise<Map<string, Known>> {
  const known = new Map<string, Known>();
  if (!addresses.length) return known;
  const [leads, contacts] = await Promise.all([
    db.lead.findMany({
      where: { status: { in: [...OPEN_LEADS] }, email: { in: addresses, mode: "insensitive" } },
      select: { id: true, email: true },
      orderBy: { createdAt: "desc" },
    }),
    db.contact.findMany({
      where: { email: { in: addresses, mode: "insensitive" } },
      select: { id: true, email: true, accountId: true },
      orderBy: { id: "desc" },
    }),
  ]);
  for (const l of leads) {
    const a = normaliseAddress(l.email);
    if (a) known.set(a, { kind: "lead", leadId: l.id });
  }
  for (const c of contacts) {
    const a = normaliseAddress(c.email);
    if (a) known.set(a, { kind: "contact", contactId: c.id, accountId: c.accountId });
  }
  return known;
}

/** A hard bounce: the address is marked invalid on every contact and lead that has it. */
export async function markBounced(db: TenantClient, address: string, at: Date): Promise<number> {
  const where = { email: { equals: address, mode: "insensitive" as const } };
  const data = { emailInvalid: address, emailInvalidAt: at };
  const [contacts, leads] = await Promise.all([
    db.contact.updateMany({ where, data }),
    db.lead.updateMany({ where, data }),
  ]);
  return contacts.count + leads.count;
}

type Candidate = {
  kind: SyncedItemKind;
  externalId: string;
  people: string[];
  draft: TimelineDraft;
  direction: MessageDirection;
};

/**
 * Reads one connected mailbox and copies what belongs on a record. Mail and meetings with
 * nobody known are left alone; private, automatic and internal ones are skipped; an item that
 * is already there (an earlier run, a colleague's mailbox) is not added again. Never throws:
 * a failure is stored on the connection in words and logged.
 */
export async function syncMailbox(
  organisationId: string,
  connectionId: string,
  deps: MailboxDeps = {},
): Promise<SyncResult> {
  const { config, client, now } = resolve(deps);
  const db = tenantDb(organisationId);
  const out: SyncResult = {
    read: 0,
    added: 0,
    skipped: 0,
    unmatched: 0,
    duplicates: 0,
    error: null,
  };
  const conn = await db.mailboxConnection.findFirst({
    where: { id: connectionId, status: { not: MailboxStatus.REVOKED } },
  });
  if (!conn) return { ...out, error: "This mailbox is not connected." };
  const providerKey = KEY_OF[conn.provider];
  const fail = async (err: unknown) => {
    const refused =
      err instanceof IntegrationError && [400, 401, 403].includes(err.httpStatus ?? 0);
    const lastError = problemText(err, providerKey);
    await db.mailboxConnection.update({
      where: { id: conn.id },
      data: { lastError, status: refused ? MailboxStatus.ERROR : conn.status, lastSyncAt: now },
      select: { id: true },
    });
    await log(db, "FAILED", {
      provider: conn.provider,
      connectionId: conn.id,
      httpStatus: err instanceof IntegrationError ? (err.httpStatus ?? null) : null,
    });
    return { ...out, error: lastError };
  };
  if (!config.key) return fail(new IntegrationError("CONFIG", "No key."));

  try {
    const connector = client(providerKey);
    const token = await accessToken(db, organisationId, conn, connector, config.key, now);
    const org = await platformDb.organisation.findUniqueOrThrow({
      where: { id: organisationId },
      select: { syncFullBody: true },
    });
    const window = {
      ...syncWindow(conn.syncedTo, now),
      fullBody: org.syncFullBody,
      ...(config.settings.mode === "mock" ? { hints: await mockHints(db, conn.userId) } : {}),
    };
    const [mail, meetings, members, mailboxes] = await Promise.all([
      conn.syncMail ? connector.listMail(token, window) : [],
      conn.syncCalendar ? connector.listMeetings(token, window) : [],
      db.membership.findMany({ select: { user: { select: { email: true } } } }),
      db.mailboxConnection.findMany({ select: { address: true } }),
    ]);
    out.read = mail.length + meetings.length;
    const internal = internalOf([
      ...members.map((m) => m.user.email),
      ...mailboxes.map((m) => m.address),
    ]);

    const candidates: Candidate[] = [];
    for (const m of mail) {
      // E14-10: a returned-mail notice marks the address on its record; it is never an event.
      const bounce = bounceOf(m);
      if (bounce) {
        if (bounce.hard && bounce.address) await markBounced(db, bounce.address, m.at);
        out.skipped += 1;
        continue;
      }
      if (mailSkip(m, internal)) {
        out.skipped += 1;
        continue;
      }
      candidates.push({
        kind: SyncedItemKind.EMAIL,
        externalId: m.id,
        people: outsiders(m, internal),
        draft: mailDraft(m, { fullBody: org.syncFullBody }),
        direction: mailDirection(m, internal) === "IN" ? MessageDirection.IN : MessageDirection.OUT,
      });
    }
    for (const m of meetings) {
      if (meetingSkip(m, internal, now)) {
        out.skipped += 1;
        continue;
      }
      candidates.push({
        kind: SyncedItemKind.MEETING,
        externalId: m.id,
        people: meetingOutsiders(m, internal),
        draft: meetingDraft(m),
        direction: MessageDirection.OUT,
      });
    }
    candidates.sort((a, b) => a.draft.occurredAt.getTime() - b.draft.occurredAt.getTime());

    const known = await knownPeople(db, [...new Set(candidates.flatMap((c) => c.people))]);
    const seen = candidates.length
      ? await db.syncedItem.findMany({
          where: { externalId: { in: candidates.map((c) => c.externalId) } },
          select: { kind: true, externalId: true },
        })
      : [];
    const have = new Set(seen.map((s) => `${s.kind}:${s.externalId}`));
    const accounts = new Set<string>();

    for (const c of candidates) {
      const who = matchKnown(c.people, known);
      if (!who) {
        out.unmatched += 1;
        continue;
      }
      if (have.has(`${c.kind}:${c.externalId}`)) {
        out.duplicates += 1;
        continue;
      }
      have.add(`${c.kind}:${c.externalId}`);
      const meta = { ...c.draft.meta, provider: conn.provider, externalId: c.externalId };
      if (who.kind === "contact") {
        const type =
          c.kind === SyncedItemKind.MEETING
            ? EngagementType.MEETING
            : c.direction === MessageDirection.IN
              ? EngagementType.EMAIL_IN
              : EngagementType.EMAIL_OUT;
        await db.$transaction(async (tx) => {
          const event = await tx.engagementEvent.create({
            data: {
              accountId: who.accountId,
              contactId: who.contactId,
              type,
              title: c.draft.title,
              body: c.draft.body,
              occurredAt: c.draft.occurredAt,
              createdById: conn.userId,
              meta,
            },
            select: { id: true },
          });
          await tx.syncedItem.create({
            data: {
              connectionId: conn.id,
              externalId: c.externalId,
              kind: c.kind,
              eventId: event.id,
            },
          });
        });
        accounts.add(who.accountId);
      } else {
        const channel =
          c.kind === SyncedItemKind.MEETING ? LeadChannel.CALENDAR : LeadChannel.EMAIL;
        // The inbound email webhook may already hold this very message.
        const there = await db.leadMessage.findFirst({
          where: { channel, externalId: c.externalId },
          select: { id: true },
        });
        await db.$transaction(async (tx) => {
          const message = there
            ? null
            : await tx.leadMessage.create({
                data: {
                  leadId: who.leadId,
                  channel,
                  direction: c.direction,
                  externalId: c.externalId,
                  body: [c.draft.title, c.draft.body].filter(Boolean).join("\n\n"),
                  sentById: c.direction === MessageDirection.OUT ? conn.userId : null,
                  meta,
                  sentAt: c.draft.occurredAt,
                },
                select: { id: true },
              });
          await tx.syncedItem.create({
            data: {
              connectionId: conn.id,
              externalId: c.externalId,
              kind: c.kind,
              leadMessageId: message?.id ?? null,
            },
          });
        });
        if (there) {
          out.duplicates += 1;
          continue;
        }
      }
      out.added += 1;
    }
    // Synced events count toward the engagement score exactly as logged ones do.
    for (const accountId of accounts) await recomputeAccountEngagementScore(db, accountId, { now });

    await db.mailboxConnection.update({
      where: { id: conn.id },
      data: {
        syncedTo: window.until,
        lastSyncAt: now,
        lastError: null,
        status: MailboxStatus.ACTIVE,
      },
      select: { id: true },
    });
    await log(db, "OK", {
      provider: conn.provider,
      connectionId: conn.id,
      read: out.read,
      added: out.added,
      skipped: out.skipped,
      unmatched: out.unmatched,
      duplicates: out.duplicates,
    });
    return out;
  } catch (err) {
    return fail(err);
  }
}

/** The tick: every connected mailbox that has not been read for a quarter of an hour. */
export async function syncDueMailboxes(
  organisationId: string,
  now: Date = new Date(),
  deps: MailboxDeps = {},
): Promise<number> {
  const due = (
    await tenantDb(organisationId).mailboxConnection.findMany({
      where: { status: MailboxStatus.ACTIVE },
      select: { id: true, lastSyncAt: true },
    })
  ).filter((c) => syncDue(c.lastSyncAt, now));
  for (const c of due) await syncMailbox(organisationId, c.id, { ...deps, now });
  return due.length;
}

/** "Sync now" on the user's own mailbox. */
export async function syncMine(
  user: SessionUser,
  raw: unknown,
  deps: MailboxDeps = {},
): Promise<SyncResult> {
  assertCan(user, "engagement.log");
  const { itemId: connectionId } = parseInput(itemSchema, raw);
  const mine = await tenantDb(user.organisationId).mailboxConnection.findFirst({
    where: { id: connectionId, userId: user.id },
    select: { id: true },
  });
  if (!mine) throw new AppError("NOT_FOUND", "That mailbox is not connected.");
  return syncMailbox(user.organisationId, mine.id, deps);
}

// ---------- Taking things back out ----------

/** Deletes what these synced items became and rescores the accounts they were on. */
async function removeFromTimeline(
  db: TenantClient,
  items: { eventId: string | null; leadMessageId: string | null }[],
  now: Date,
): Promise<number> {
  const eventIds = items.flatMap((i) => (i.eventId ? [i.eventId] : []));
  const messageIds = items.flatMap((i) => (i.leadMessageId ? [i.leadMessageId] : []));
  const events = eventIds.length
    ? await db.engagementEvent.findMany({
        where: { id: { in: eventIds } },
        select: { id: true, accountId: true },
      })
    : [];
  if (events.length) {
    await db.engagementEvent.deleteMany({ where: { id: { in: events.map((e) => e.id) } } });
  }
  const messages = messageIds.length
    ? (await db.leadMessage.deleteMany({ where: { id: { in: messageIds } } })).count
    : 0;
  for (const accountId of new Set(events.map((e) => e.accountId))) {
    await recomputeAccountEngagementScore(db, accountId, { now });
  }
  return events.length + messages;
}

/**
 * The user marks one synced item private: it leaves the record and never comes back, from
 * their mailbox or a colleague's. Only the person whose sync added it may do this.
 */
export async function markSyncedPrivate(
  user: SessionUser,
  raw: unknown,
  now: Date = new Date(),
): Promise<void> {
  const { itemId } = parseInput(itemSchema, raw);
  const db = tenantDb(user.organisationId);
  const item = await db.syncedItem.findFirst({
    where: { id: itemId, connection: { userId: user.id } },
    select: { id: true, eventId: true, leadMessageId: true, kind: true },
  });
  if (!item) throw new AppError("NOT_FOUND", "That item is not from your mailbox.");
  await withAudit(
    {
      actor: user,
      entity: "SyncedItem",
      entityId: item.id,
      action: "DELETE",
      before: { kind: item.kind, private: false },
      after: { private: true },
    },
    async () => {
      await removeFromTimeline(db, [item], now);
      await db.syncedItem.update({
        where: { id: item.id },
        data: { private: true, eventId: null, leadMessageId: null },
        select: { id: true },
      });
    },
  );
}

/**
 * Disconnects the user's mailbox: the grant is revoked where the provider allows, the tokens
 * are wiped and nothing more is read. With `remove`, everything its sync added leaves the
 * timeline too; without, it stays (and stays known, so a colleague's sync does not add it
 * again).
 */
export async function disconnectMailbox(
  user: SessionUser,
  raw: unknown,
  deps: MailboxDeps = {},
): Promise<{ removed: number }> {
  const input = parseInput(disconnectSchema, raw);
  const { config, client, now } = resolve(deps);
  const db = tenantDb(user.organisationId);
  const conn = await db.mailboxConnection.findFirst({
    where: { id: input.connectionId, userId: user.id },
  });
  if (!conn) throw new AppError("NOT_FOUND", "That mailbox is not connected.");
  // Revoking is best effort: the tokens are wiped either way.
  if (config.key && conn.accessTokenEnc) {
    const context = tokenContext(user.organisationId, conn.userId, conn.provider);
    const access = openValue(conn.accessTokenEnc, config.key, context);
    const refresh = conn.refreshTokenEnc
      ? openValue(conn.refreshTokenEnc, config.key, context)
      : null;
    if (access) {
      await client(KEY_OF[conn.provider])
        .revoke({ accessToken: access, refreshToken: refresh, expiresAt: conn.tokenExpiresAt })
        .catch(() => null);
    }
  }
  return withAudit(
    {
      actor: user,
      entity: "MailboxConnection",
      entityId: conn.id,
      action: "DELETE",
      before: { provider: conn.provider, address: conn.address, status: conn.status },
      after: (r: { removed: number }) => ({ status: MailboxStatus.REVOKED, removed: r.removed }),
    },
    async () => {
      let removed = 0;
      if (input.remove) {
        const items = await db.syncedItem.findMany({
          where: { connectionId: conn.id, private: false },
          select: { id: true, eventId: true, leadMessageId: true },
        });
        removed = await removeFromTimeline(db, items, now);
        // Items marked private stay, so they still never come back.
        await db.syncedItem.deleteMany({ where: { connectionId: conn.id, private: false } });
      }
      await db.mailboxConnection.update({
        where: { id: conn.id },
        data: {
          status: MailboxStatus.REVOKED,
          accessTokenEnc: "",
          refreshTokenEnc: null,
          tokenExpiresAt: null,
          lastError: null,
        },
        select: { id: true },
      });
      return { removed };
    },
  );
}

/** What the user's mailbox syncs: mail, meetings, or both. */
export async function saveMailboxOptions(user: SessionUser, raw: unknown) {
  assertCan(user, "engagement.log");
  const input = parseInput(mailboxOptionsSchema, raw);
  const db = tenantDb(user.organisationId);
  const before = await db.mailboxConnection.findFirst({
    where: { id: input.connectionId, userId: user.id },
    select: { id: true, syncMail: true, syncCalendar: true, sendAs: true },
  });
  if (!before) throw new AppError("NOT_FOUND", "That mailbox is not connected.");
  const data = {
    syncMail: input.syncMail,
    syncCalendar: input.syncCalendar,
    sendAs: input.sendAs ?? before.sendAs,
  };
  return withAudit(
    {
      actor: user,
      entity: "MailboxConnection",
      entityId: before.id,
      action: "UPDATE",
      before: {
        syncMail: before.syncMail,
        syncCalendar: before.syncCalendar,
        sendAs: before.sendAs,
      },
      after: data,
    },
    () =>
      db.mailboxConnection.update({
        where: { id: before.id },
        data,
        select: { id: true, syncMail: true, syncCalendar: true, sendAs: true },
      }),
  );
}

/** Whether the organisation keeps the whole text of synced mail. Admins. */
export async function saveSyncFullBody(user: SessionUser, raw: unknown): Promise<boolean> {
  assertRole(user, ["ADMIN"]);
  const { fullBody } = parseInput(fullBodySchema, raw);
  const before = await platformDb.organisation.findUniqueOrThrow({
    where: { id: user.organisationId },
    select: { syncFullBody: true },
  });
  await withAudit(
    {
      actor: user,
      entity: "Organisation",
      entityId: user.organisationId,
      action: "UPDATE",
      before,
      after: { syncFullBody: fullBody },
    },
    () =>
      platformDb.organisation.update({
        where: { id: user.organisationId },
        data: { syncFullBody: fullBody },
        select: { id: true },
      }),
  );
  return fullBody;
}
