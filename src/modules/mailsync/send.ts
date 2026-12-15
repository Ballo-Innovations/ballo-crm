// mailsync module - sending email as the user (E14-10). One door for the email a person sends
// from the CRM (a thread, a template, a sequence step): through their own connected mailbox
// when they chose that, otherwise through the shared sender (BalloAds) as before. An address
// that bounced is refused either way. Never throws: the answer is the registry's result shape.

import "server-only";

import { MailboxStatus, SyncedItemKind } from "@prisma/client";

import { formatFor } from "@/lib/format";
import { getOrganisationLocale } from "@/lib/organisation";
import { tenantDb, type TenantClient } from "@/lib/tenant-db";
import { getAdapter, type RegistryDeps } from "@/modules/integrations/registry";
import { IntegrationError, toFailure } from "@/modules/integrations/service";
import type { AdapterResult } from "@/modules/integrations/types";

import {
  KEY_OF,
  MAILBOX_LOG_ADAPTER,
  accessToken,
  problemText,
  resolve,
  type MailboxDeps,
} from "./mutations";
import type { SEND_LIMITS } from "./sending";
import { BOUNCED_TEXT, isBounced, throttle, throttleText, type Throttle } from "./sending";

export type SendDeps = Partial<RegistryDeps> & { mailbox?: MailboxDeps };

type Sent = AdapterResult<{ messageId: string }>;

const refuse = (message: string, logId: string | null = null): Sent => ({
  ok: false,
  error: { code: "INVALID_REQUEST", message },
  logId,
});

/** Whether a hard bounce came back for this address on any contact or lead that has it. */
export async function addressBounced(db: TenantClient, to: string): Promise<boolean> {
  const where = {
    email: { equals: to, mode: "insensitive" as const },
    emailInvalid: { not: null },
  };
  const [contacts, leads] = await Promise.all([
    db.contact.findMany({ where, select: { email: true, emailInvalid: true } }),
    db.lead.findMany({ where, select: { email: true, emailInvalid: true } }),
  ]);
  return [...contacts, ...leads].some((r) => isBounced(r.email, r.emailInvalid));
}

/** The user's mailbox that their email goes out from, or null. */
async function sendingMailbox(db: TenantClient, userId: string) {
  return db.mailboxConnection.findFirst({
    where: { userId, sendAs: true, status: MailboxStatus.ACTIVE },
    orderBy: { createdAt: "asc" },
  });
}

async function throttleFor(
  db: TenantClient,
  conn: { id: string; provider: keyof typeof SEND_LIMITS },
  now: Date,
): Promise<Throttle> {
  const sent = await db.syncedItem.findMany({
    where: { connectionId: conn.id, sentAt: { gt: new Date(now.getTime() - 86_400_000) } },
    select: { sentAt: true },
  });
  return throttle(
    sent.flatMap((s) => (s.sentAt ? [s.sentAt] : [])),
    conn.provider,
    now,
  );
}

/**
 * For a sequence (E14-10): when the user's mailbox is at its limit, the time a step should
 * wait until, so it queues instead of failing. Null: send now (or no mailbox is used).
 */
export async function mailboxSendWait(
  organisationId: string,
  userId: string,
  now: Date = new Date(),
): Promise<Date | null> {
  const db = tenantDb(organisationId);
  const conn = await sendingMailbox(db, userId);
  if (!conn) return null;
  const t = await throttleFor(db, conn, now);
  return t.ok ? null : t.retryAt;
}

/**
 * Sends one email for a user. With a connected mailbox set to send, it goes out as them and is
 * remembered by its Message-ID, so the sync does not add the sent copy and the reply joins the
 * same thread. Without one (or for mail no user sends), it goes through the shared sender.
 */
export async function sendUserEmail(
  organisationId: string,
  userId: string | null | undefined,
  msg: { to: string; subject: string; text: string },
  deps: SendDeps = {},
): Promise<Sent> {
  const db = tenantDb(organisationId);
  const { mailbox, ...registry } = deps;
  if (await addressBounced(db, msg.to)) return refuse(BOUNCED_TEXT);
  const conn = userId ? await sendingMailbox(db, userId) : null;
  if (!conn) return getAdapter("email", { ...registry, organisationId }).send(msg);

  const { config, client, now } = resolve(mailbox ?? {});
  const provider = KEY_OF[conn.provider];
  const log = async (status: "OK" | "FAILED", extra: Record<string, string | number | null>) => {
    const row = await db.integrationLog
      .create({
        data: {
          adapter: MAILBOX_LOG_ADAPTER,
          direction: "OUT",
          status,
          payload: { op: "send", provider: conn.provider, connectionId: conn.id, ...extra },
        },
        select: { id: true },
      })
      .catch(() => null);
    return row?.id ?? null;
  };

  const limit = await throttleFor(db, conn, now);
  if (!limit.ok) {
    const locale = await getOrganisationLocale(organisationId);
    return refuse(throttleText(limit, formatFor(locale).time(limit.retryAt)));
  }
  try {
    if (!config.key) throw new IntegrationError("CONFIG", "No key.");
    const connector = client(provider);
    const token = await accessToken(db, organisationId, conn, connector, config.key, now);
    const sent = await connector.send(token, { from: conn.address, ...msg });
    await db.syncedItem
      .create({
        data: {
          connectionId: conn.id,
          externalId: sent.id,
          kind: SyncedItemKind.EMAIL,
          sentAt: now,
        },
      })
      .catch(() => null);
    return { ok: true, data: { messageId: sent.id }, logId: await log("OK", {}) };
  } catch (err) {
    const failure = toFailure(err);
    const refused = [400, 401, 403].includes(failure.httpStatus ?? 0);
    const text = problemText(err, provider).replace("read this mailbox", "use this mailbox");
    if (refused) {
      await db.mailboxConnection.update({
        where: { id: conn.id },
        data: { status: MailboxStatus.ERROR, lastError: text },
        select: { id: true },
      });
    }
    const logId = await log("FAILED", { httpStatus: failure.httpStatus ?? null });
    return {
      ok: false,
      error: { code: failure.code, message: `The email was not sent. ${text}` },
      logId,
    };
  }
}
