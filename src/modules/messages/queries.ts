// messages module - reads (E9-10). Every read goes through tenantDb for the user's organisation
// (ADR-005) and the account read filter, so a rep sees conversations on accounts they may see.

import "server-only";

import { Stage, type Prisma } from "@prisma/client";

import { accountReadFilter, type RbacUser } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";

import {
  buildConversations,
  channelsFor,
  defaultChannel,
  filterConversations,
  toThreadMessage,
} from "./service";
import {
  CONVERSATION_SCAN_LIMIT,
  MESSAGE_TYPES,
  PICKER_LIMIT,
  THREAD_LIMIT,
  type ContactChoice,
  type ConversationRow,
  type MessagesParams,
  type Thread,
} from "./types";

const fullName = (c: { firstName: string; lastName: string }) =>
  `${c.firstName} ${c.lastName}`.trim();

function messageWhere(user: RbacUser): Prisma.EngagementEventWhereInput {
  return {
    type: { in: [...MESSAGE_TYPES] },
    contactId: { not: null },
    account: accountReadFilter(user),
  };
}

/**
 * Every conversation the user may see (one per contact), newest first, then the page's filters.
 * Reads the latest CONVERSATION_SCAN_LIMIT messages; older conversations drop off the list but
 * stay on the account timeline.
 */
export async function listConversations(
  user: RbacUser,
  params: Pick<MessagesParams, "q" | "channel" | "unread">,
): Promise<{ rows: ConversationRow[]; total: number; unread: number }> {
  const db = tenantDb(user.organisationId);
  const events = await db.engagementEvent.findMany({
    where: messageWhere(user),
    orderBy: { occurredAt: "desc" },
    take: CONVERSATION_SCAN_LIMIT,
    select: {
      id: true,
      type: true,
      title: true,
      body: true,
      occurredAt: true,
      meta: true,
      contactId: true,
      contact: {
        select: {
          firstName: true,
          lastName: true,
          accountId: true,
          account: { select: { name: true } },
        },
      },
    },
  });
  const contacts = new Map(
    events.flatMap((e) =>
      e.contactId && e.contact
        ? [
            [
              e.contactId,
              {
                name: fullName(e.contact),
                accountId: e.contact.accountId,
                accountName: e.contact.account.name,
              },
            ] as const,
          ]
        : [],
    ),
  );
  const all = buildConversations(events, contacts);
  return {
    rows: filterConversations(all, params),
    total: all.length,
    unread: all.filter((r) => r.unread).length,
  };
}

/** How many conversations have an unread reply, for the sidebar badge. Never throws. */
export async function countUnreadConversations(user: RbacUser): Promise<number> {
  try {
    const db = tenantDb(user.organisationId);
    const rows = await db.engagementEvent.findMany({
      where: { ...messageWhere(user), meta: { path: ["unread"], equals: true } },
      distinct: ["contactId"],
      select: { contactId: true },
    });
    return rows.length;
  } catch {
    // The badge is a hint: a failed count must not break the app shell.
    return 0;
  }
}

/**
 * One conversation: the contact, its messages oldest first (the latest THREAD_LIMIT), and the
 * account panel. Null when the contact does not exist or is on an account the user cannot see.
 */
export async function getThread(user: RbacUser, contactId: string): Promise<Thread | null> {
  const db = tenantDb(user.organisationId);
  const contact = await db.contact.findFirst({
    where: { id: contactId, account: accountReadFilter(user) },
    select: {
      id: true,
      firstName: true,
      lastName: true,
      title: true,
      phone: true,
      email: true,
      accountId: true,
      account: {
        select: { id: true, name: true, sector: true, tier: true, engagementScore: true },
      },
    },
  });
  if (!contact) return null;

  const [events, deals, recent] = await Promise.all([
    db.engagementEvent.findMany({
      where: { contactId: contact.id, type: { in: [...MESSAGE_TYPES] } },
      orderBy: { occurredAt: "desc" },
      take: THREAD_LIMIT,
      select: {
        id: true,
        type: true,
        title: true,
        body: true,
        occurredAt: true,
        meta: true,
        contactId: true,
      },
    }),
    db.opportunity.findMany({
      where: {
        accountId: contact.accountId,
        stage: { notIn: [Stage.CLOSED_WON, Stage.CLOSED_LOST] },
      },
      orderBy: { amount: "desc" },
      take: 4,
      select: { id: true, name: true, stage: true, amount: true, grade: true, score: true },
    }),
    db.engagementEvent.findMany({
      where: { accountId: contact.accountId, type: { notIn: [...MESSAGE_TYPES] } },
      orderBy: { occurredAt: "desc" },
      take: 3,
      select: { id: true, type: true, title: true, occurredAt: true },
    }),
  ]);

  const messages = events.flatMap((e) => toThreadMessage(e) ?? []).reverse();
  const channels = channelsFor(contact);
  const last = messages.findLast((m) => m.direction === "out") ?? messages.at(-1) ?? null;
  return {
    contact: {
      id: contact.id,
      name: fullName(contact),
      title: contact.title,
      phone: contact.phone,
      email: contact.email,
      accountId: contact.accountId,
      accountName: contact.account.name,
      channels,
    },
    messages,
    account: {
      id: contact.account.id,
      name: contact.account.name,
      sector: contact.account.sector,
      tier: contact.account.tier,
      engagementScore: contact.account.engagementScore,
      deals,
      recent: recent.map((e) => ({ id: e.id, type: e.type, title: e.title, at: e.occurredAt })),
    },
    defaultChannel: defaultChannel(channels, last?.channel ?? null),
  };
}

/** Contacts for the New message picker, matching a name or account, with what each can receive. */
export async function searchMessageContacts(user: RbacUser, q: string): Promise<ContactChoice[]> {
  const db = tenantDb(user.organisationId);
  const words = q.trim().split(/\s+/).filter(Boolean).slice(0, 4);
  const contacts = await db.contact.findMany({
    where: {
      account: accountReadFilter(user),
      AND: words.map((w) => ({
        OR: [
          { firstName: { contains: w, mode: "insensitive" as const } },
          { lastName: { contains: w, mode: "insensitive" as const } },
          { account: { name: { contains: w, mode: "insensitive" as const } } },
        ],
      })),
    },
    orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
    take: PICKER_LIMIT,
    select: {
      id: true,
      firstName: true,
      lastName: true,
      title: true,
      phone: true,
      email: true,
      account: { select: { name: true } },
    },
  });
  return contacts.map((c) => ({
    id: c.id,
    name: fullName(c),
    title: c.title,
    accountName: c.account.name,
    channels: channelsFor(c),
  }));
}
