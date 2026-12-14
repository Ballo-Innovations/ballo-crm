// mailsync module - reads (E17-05). Through tenantDb for the user's organisation (ADR-005).
// A user sees only their own mailbox and what their own sync added.

import "server-only";

import { MailboxStatus } from "@prisma/client";

import { db as platformDb } from "@/lib/db";
import type { RbacUser } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";

import { providerAvailable } from "./connector";
import { mailboxConfig, type MailboxDeps } from "./mutations";
import { SEND_LIMITS } from "./sending";
import type { MailboxView, SyncedRow } from "./types";

const RECENT = 15;

export async function getMailboxView(user: RbacUser, deps: MailboxDeps = {}): Promise<MailboxView> {
  const db = tenantDb(user.organisationId);
  const settings = (deps.config ?? mailboxConfig()).settings;
  const hasKey = !!(deps.config ?? mailboxConfig()).key;
  const [org, connections, items] = await Promise.all([
    platformDb.organisation.findUniqueOrThrow({
      where: { id: user.organisationId },
      select: { syncFullBody: true },
    }),
    db.mailboxConnection.findMany({
      where: { userId: user.id, status: { not: MailboxStatus.REVOKED } },
      orderBy: { createdAt: "asc" },
      select: {
        id: true,
        provider: true,
        address: true,
        status: true,
        syncMail: true,
        syncCalendar: true,
        sendAs: true,
        lastSyncAt: true,
        lastError: true,
        _count: {
          select: {
            items: {
              where: {
                private: false,
                OR: [{ eventId: { not: null } }, { leadMessageId: { not: null } }],
              },
            },
          },
        },
      },
    }),
    db.syncedItem.findMany({
      where: {
        private: false,
        connection: { userId: user.id },
        OR: [{ eventId: { not: null } }, { leadMessageId: { not: null } }],
      },
      orderBy: { syncedAt: "desc" },
      take: RECENT * 2,
      select: { id: true, kind: true, eventId: true, leadMessageId: true },
    }),
  ]);
  const now = deps.now ?? new Date();
  const sent = connections.length
    ? await db.syncedItem.findMany({
        where: {
          connectionId: { in: connections.map((c) => c.id) },
          sentAt: { gt: new Date(now.getTime() - 86_400_000) },
        },
        select: { connectionId: true, sentAt: true },
      })
    : [];
  const eventIds = items.flatMap((i) => (i.eventId ? [i.eventId] : []));
  const messageIds = items.flatMap((i) => (i.leadMessageId ? [i.leadMessageId] : []));
  const [events, messages] = await Promise.all([
    eventIds.length
      ? db.engagementEvent.findMany({
          where: { id: { in: eventIds } },
          select: {
            id: true,
            title: true,
            occurredAt: true,
            accountId: true,
            account: { select: { name: true } },
          },
        })
      : [],
    messageIds.length
      ? db.leadMessage.findMany({
          where: { id: { in: messageIds } },
          select: {
            id: true,
            body: true,
            sentAt: true,
            leadId: true,
            lead: { select: { company: true } },
          },
        })
      : [],
  ]);
  const eventOf = new Map(events.map((e) => [e.id, e]));
  const messageOf = new Map(messages.map((m) => [m.id, m]));
  const recent = items
    .flatMap((i): SyncedRow[] => {
      const e = i.eventId ? eventOf.get(i.eventId) : undefined;
      if (e) {
        return [
          {
            id: i.id,
            kind: i.kind,
            title: e.title,
            on: e.account.name,
            href: `/accounts?open=${e.accountId}`,
            at: e.occurredAt,
          },
        ];
      }
      const m = i.leadMessageId ? messageOf.get(i.leadMessageId) : undefined;
      if (!m) return [];
      return [
        {
          id: i.id,
          kind: i.kind,
          title: m.body.split("\n")[0] ?? "",
          on: m.lead.company,
          href: `/leads?open=${m.leadId}`,
          at: m.sentAt,
        },
      ];
    })
    .sort((a, b) => b.at.getTime() - a.at.getTime())
    .slice(0, RECENT);
  return {
    available: {
      google: hasKey && providerAvailable("google", settings),
      microsoft: hasKey && providerAvailable("microsoft", settings),
    },
    connections: connections.map(({ _count, ...c }) => {
      const times = sent.filter((s) => s.connectionId === c.id).map((s) => s.sentAt!.getTime());
      return {
        ...c,
        added: _count.items,
        sent: {
          hour: times.filter((t) => t > now.getTime() - 3_600_000).length,
          day: times.length,
          hourLimit: SEND_LIMITS[c.provider].hour,
          dayLimit: SEND_LIMITS[c.provider].day,
        },
      };
    }),
    recent,
    fullBody: org.syncFullBody,
    canSetFullBody: user.role === "ADMIN",
  };
}
