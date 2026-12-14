// messages module - reads (E9-10). Every read goes through tenantDb for the user's organisation
// (ADR-005) and the account read filter, so a rep sees conversations on accounts they may see.

import "server-only";

import type { Prisma } from "@prisma/client";

import { OPEN_STAGE_FILTER } from "@/modules/pipeline/types";

import { accountReadFilter, scopeFor, type RbacUser } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";
import { leadReadFilter, REVIEWED_ONLY } from "@/modules/pipeline/queries";
import { blockedBy, dncKeysFor } from "@/modules/privacy/service";

import {
  buildConversations,
  channelsFor,
  defaultChannel,
  filterConversations,
  toThreadMessage,
} from "./service";
import {
  ACCOUNT_OPTION_LIMIT,
  CONVERSATION_SCAN_LIMIT,
  MESSAGE_TYPES,
  PICKER_LEAD_LIMIT,
  PICKER_LIMIT,
  THREAD_LIMIT,
  BULK_MAX,
  CHANNEL_LABEL,
  type AccountOption,
  type AudienceMember,
  type AudienceQuery,
  type ContactChoice,
  type LeadChoice,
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
        stage: OPEN_STAGE_FILTER,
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
  const keys = dncKeysFor({ email: contact.email, phone: contact.phone });
  const listed = keys.length
    ? await db.doNotContact.findMany({
        where: { OR: keys.map((k) => ({ kind: k.kind, value: k.value })) },
        select: { kind: true, value: true },
      })
    : [];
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
    canDraft: blockedBy(listed, { email: contact.email, phone: contact.phone }) === null,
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

/**
 * Leads matching the picker's search (company, contact name or email): worked leads the user may
 * see that are not converted yet. A converted lead is a contact on its account by then.
 */
export async function searchMessageLeads(user: RbacUser, q: string): Promise<LeadChoice[]> {
  const words = q.trim().split(/\s+/).filter(Boolean).slice(0, 4);
  if (words.length === 0) return [];
  const db = tenantDb(user.organisationId);
  const leads = await db.lead.findMany({
    where: {
      AND: [
        await leadReadFilter(user),
        REVIEWED_ONLY,
        { convertedAccountId: null },
        ...words.map((w) => {
          const contains = { contains: w, mode: "insensitive" as const };
          return { OR: [{ company: contains }, { contactName: contains }, { email: contains }] };
        }),
      ],
    },
    orderBy: { createdAt: "desc" },
    take: PICKER_LEAD_LIMIT,
    select: { id: true, contactName: true, company: true, status: true, phone: true, email: true },
  });
  return leads.map((l) => ({
    id: l.id,
    contactName: l.contactName,
    company: l.company,
    status: l.status,
    hasPhone: !!l.phone?.trim(),
    hasEmail: !!l.email?.trim(),
    phone: l.phone?.trim() || null,
    email: l.email?.trim() || null,
  }));
}

/** Accounts the user may add a contact to (records.edit), by name, for the picker's form. */
export async function searchAccountOptions(user: RbacUser, q: string): Promise<AccountOption[]> {
  const edit = scopeFor(user.role, "records.edit");
  if (edit === "none") return [];
  const db = tenantDb(user.organisationId);
  const words = q.trim().split(/\s+/).filter(Boolean).slice(0, 4);
  return db.account.findMany({
    where: {
      AND: [
        accountReadFilter(user),
        edit === "own" ? { ownerId: user.id } : {},
        ...words.map((w) => ({ name: { contains: w, mode: "insensitive" as const } })),
      ],
    },
    orderBy: { name: "asc" },
    take: ACCOUNT_OPTION_LIMIT,
    select: { id: true, name: true },
  });
}

/**
 * Who a message on `channel` can go to, for the compose flow's audience step: contacts (on
 * accounts the user may see, optionally one tier) or worked leads (optionally one status), matched
 * by the search. Each says why not when it cannot get the message: no address for the channel, or
 * on the do-not-contact list. Up to BULK_MAX, reachable people first.
 */
export async function listAudience(
  user: RbacUser,
  query: AudienceQuery,
): Promise<AudienceMember[]> {
  const db = tenantDb(user.organisationId);
  const words = query.q.split(/\s+/).filter(Boolean).slice(0, 4);
  const contains = (w: string) => ({ contains: w, mode: "insensitive" as const });
  const people: {
    id: string;
    name: string;
    detail: string;
    phone: string | null;
    email: string | null;
  }[] =
    query.audience === "contacts"
      ? (
          await db.contact.findMany({
            where: {
              account: {
                AND: [accountReadFilter(user), query.tier ? { tier: query.tier } : {}],
              },
              AND: words.map((w) => ({
                OR: [
                  { firstName: contains(w) },
                  { lastName: contains(w) },
                  { account: { name: contains(w) } },
                ],
              })),
            },
            orderBy: [{ account: { name: "asc" } }, { firstName: "asc" }],
            take: BULK_MAX * 2,
            select: {
              id: true,
              firstName: true,
              lastName: true,
              title: true,
              phone: true,
              email: true,
              account: { select: { name: true } },
            },
          })
        ).map((c) => ({
          id: c.id,
          name: fullName(c),
          detail: c.title ? `${c.title} · ${c.account.name}` : c.account.name,
          phone: c.phone,
          email: c.email,
        }))
      : (
          await db.lead.findMany({
            where: {
              AND: [
                await leadReadFilter(user),
                REVIEWED_ONLY,
                { convertedAccountId: null },
                query.leadStatus ? { status: query.leadStatus } : {},
                ...words.map((w) => ({
                  OR: [
                    { company: contains(w) },
                    { contactName: contains(w) },
                    { email: contains(w) },
                  ],
                })),
              ],
            },
            orderBy: { createdAt: "desc" },
            take: BULK_MAX * 2,
            select: { id: true, contactName: true, company: true, phone: true, email: true },
          })
        ).map((l) => ({
          id: l.id,
          name: l.contactName,
          detail: l.company,
          phone: l.phone,
          email: l.email,
        }));

  const listed = await db.doNotContact.findMany({
    where: {
      OR: people.flatMap((p) => dncKeysFor(p)).map((k) => ({ kind: k.kind, value: k.value })),
    },
    select: { kind: true, value: true },
  });
  const members = people.map((p): AudienceMember => {
    const address = (query.channel === "email" ? p.email : p.phone)?.trim() || null;
    const blocked = !address
      ? `No ${query.channel === "email" ? "email" : "phone"} for ${CHANNEL_LABEL[query.channel]}`
      : blockedBy(listed, query.channel === "email" ? { email: address } : { phone: address })
        ? "On the do-not-contact list"
        : null;
    return { id: p.id, name: p.name, detail: p.detail, address, blocked };
  });
  return [...members.filter((m) => !m.blocked), ...members.filter((m) => m.blocked)].slice(
    0,
    BULK_MAX,
  );
}
