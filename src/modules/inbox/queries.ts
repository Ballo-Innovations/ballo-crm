// inbox module - reads (E14-09, E21-11). Every read goes through tenantDb for the user's
// organisation (ADR-005); conversations come from the messages module, which applies the
// account read filter, so the inbox never shows a conversation the user could not open.

import "server-only";

import { db as rootDb } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { accountReadFilter, can, type RbacUser } from "@/lib/rbac";
import { tenantDb, type TenantClient } from "@/lib/tenant-db";
import { listConversations } from "@/modules/messages/queries";
import { directionOf } from "@/modules/messages/service";
import { MESSAGE_TYPES, type ConversationRow, type MessagesParams } from "@/modules/messages/types";

import {
  DEFAULT_RESPONSE_MINUTES,
  INBOX_VIEWS,
  canAssign,
  checkClaim,
  inView,
  isOverdue,
  mayRelease,
  otherReplying,
  rangeOf,
  responseSamples,
  responseStats,
  threadStatus,
  type InboxView,
  type TimedMessage,
} from "./service";
import type {
  InboxCounts,
  Person,
  ResponseTimes,
  StatusFilter,
  ThreadInbox,
  ThreadState,
} from "./types";

export async function responseMinutesOf(organisationId: string): Promise<number> {
  const row = await rootDb.organisation.findUnique({
    where: { id: organisationId },
    select: { inboxResponseMinutes: true },
  });
  return row?.inboxResponseMinutes ?? DEFAULT_RESPONSE_MINUTES;
}

/** Active members by id. */
async function peopleById(db: TenantClient): Promise<Map<string, Person & { sends: boolean }>> {
  const members = await db.membership.findMany({
    where: { active: true },
    select: { userId: true, role: true, user: { select: { name: true } } },
  });
  return new Map(
    members.map((m) => [
      m.userId,
      { id: m.userId, name: m.user.name, sends: can({ role: m.role }, "engagement.log") },
    ]),
  );
}

/**
 * The people whose conversations count as the viewer's team: the reporting line for a manager
 * who has one, otherwise everyone in a team the viewer is in, and for someone in no team the
 * whole organisation.
 */
async function teamUserIds(
  db: TenantClient,
  user: RbacUser,
  everyone: Iterable<string>,
): Promise<Set<string>> {
  if (user.reportIds?.length) return new Set(user.reportIds);
  const mine = await db.teamMember.findMany({
    where: { userId: user.id },
    select: { teamId: true },
  });
  if (mine.length === 0) return new Set(everyone);
  const mates = await db.teamMember.findMany({
    where: { teamId: { in: mine.map((t) => t.teamId) } },
    select: { userId: true },
  });
  return new Set([user.id, ...mates.map((m) => m.userId)]);
}

function stateFor(
  row: ConversationRow,
  stored: { assigneeId: string | null; closedAt: Date | null } | undefined,
  people: ReadonlyMap<string, Person>,
  responseMinutes: number,
  now: Date,
): ThreadState {
  const status = threadStatus({
    lastAt: row.lastAt,
    lastDirection: row.lastDirection,
    closedAt: stored?.closedAt ?? null,
  });
  const waitingSince = status === "CLOSED" ? null : row.waitingSince;
  const assignee = stored?.assigneeId ? (people.get(stored.assigneeId) ?? null) : null;
  return {
    contactId: row.contactId,
    assignee: assignee ? { id: assignee.id, name: assignee.name } : null,
    status,
    waitingSince,
    overdue: isOverdue(waitingSince, now, responseMinutes),
  };
}

export type InboxList = {
  rows: (ConversationRow & { inbox: ThreadState })[];
  total: number;
  unread: number;
  counts: InboxCounts;
  overdue: number;
};

/**
 * The conversation list with the inbox's state on each row, narrowed to a view (Mine,
 * Unassigned, Team) and a status. The counts are per view, before the status filter.
 */
export async function listInbox(
  user: RbacUser,
  params: Pick<MessagesParams, "q" | "channel" | "unread"> & {
    view: InboxView;
    status: StatusFilter;
  },
  now: Date = new Date(),
): Promise<InboxList> {
  const db = tenantDb(user.organisationId);
  const [list, people, responseMinutes] = await Promise.all([
    listConversations(user, params),
    peopleById(db),
    responseMinutesOf(user.organisationId),
  ]);
  const ids = list.rows.map((r) => r.contactId);
  const [stored, team] = await Promise.all([
    db.inboxThread.findMany({
      where: { contactId: { in: ids } },
      select: { contactId: true, assigneeId: true, closedAt: true },
    }),
    teamUserIds(db, user, people.keys()),
  ]);
  const byContact = new Map(stored.map((s) => [s.contactId, s]));
  const rows = list.rows.map((r) => ({
    ...r,
    inbox: stateFor(r, byContact.get(r.contactId), people, responseMinutes, now),
  }));
  const viewOf = (view: InboxView) =>
    rows.filter((r) => inView(view, { assigneeId: r.inbox.assignee?.id ?? null }, user, team));
  const counts = Object.fromEntries(
    INBOX_VIEWS.map((v) => [v, viewOf(v).filter((r) => r.inbox.status !== "CLOSED").length]),
  ) as InboxCounts;
  const shown = viewOf(params.view).filter(
    (r) => params.status === "any" || r.inbox.status === params.status,
  );
  return {
    rows: shown,
    total: list.total,
    unread: list.unread,
    counts,
    overdue: rows.filter((r) => r.inbox.overdue).length,
  };
}

/** The inbox bar of one open conversation. Null when the user cannot see the contact. */
export async function getThreadInbox(
  user: RbacUser,
  contactId: string,
  now: Date = new Date(),
): Promise<ThreadInbox | null> {
  const db = tenantDb(user.organisationId);
  const contact = await db.contact.findFirst({
    where: { id: contactId, account: accountReadFilter(user) },
    select: { id: true },
  });
  if (!contact) return null;
  const [events, stored, people, responseMinutes] = await Promise.all([
    db.engagementEvent.findMany({
      where: { contactId, type: { in: [...MESSAGE_TYPES] } },
      orderBy: { occurredAt: "desc" },
      take: 200,
      select: { type: true, meta: true, occurredAt: true },
    }),
    db.inboxThread.findFirst({
      where: { contactId },
      select: { assigneeId: true, closedAt: true, replyingById: true, replyingAt: true },
    }),
    peopleById(db),
    responseMinutesOf(user.organisationId),
  ]);
  const messages = events.map((e) => ({
    direction: directionOf(e.type, e.meta),
    at: e.occurredAt,
  }));
  // Newest first: the wait began at the oldest message from them since our last reply.
  let since: Date | null = null;
  for (const m of messages) {
    if (m.direction === "out") break;
    since = m.at;
  }
  const last = messages[0];
  const status = last
    ? threadStatus({
        lastAt: last.at,
        lastDirection: last.direction,
        closedAt: stored?.closedAt ?? null,
      })
    : stored?.closedAt
      ? "CLOSED"
      : "OPEN";
  const waitingSince = status === "CLOSED" ? null : since;
  const assigneeId = stored?.assigneeId ?? null;
  const assignee = assigneeId ? (people.get(assigneeId) ?? null) : null;
  const sends = can(user, "engagement.log");
  const replyingId = stored ? otherReplying(stored, user.id, now) : null;
  const replying = replyingId ? (people.get(replyingId) ?? null) : null;
  return {
    contactId,
    assignee: assignee ? { id: assignee.id, name: assignee.name } : null,
    status,
    waitingSince,
    overdue: isOverdue(waitingSince, now, responseMinutes),
    responseMinutes,
    canClaim: sends && assigneeId !== user.id && checkClaim({ assigneeId }, user).ok,
    canAssign: sends && canAssign(user.role),
    canRelease: sends && assigneeId !== null && mayRelease({ assigneeId }, user),
    canClose: sends,
    people:
      sends && canAssign(user.role)
        ? [...people.values()]
            .filter((p) => p.sends)
            .map((p) => ({ id: p.id, name: p.name }))
            .sort((a, b) => a.name.localeCompare(b.name))
        : [],
    replying: replying ? { id: replying.id, name: replying.name } : null,
  };
}

/**
 * Median first response and reply time per rep, for customer messages that arrived in a date
 * range. Managers and admins only. Each reply is credited to the person who sent it.
 */
export async function getResponseTimes(
  user: RbacUser,
  raw: { from?: string | null; to?: string | null },
  now: Date = new Date(),
): Promise<ResponseTimes> {
  if (!canAssign(user.role)) {
    throw new AppError("FORBIDDEN", "Response times are for managers and admins.");
  }
  const db = tenantDb(user.organisationId);
  const range = rangeOf(raw.from, raw.to, now);
  const [events, people, responseMinutes] = await Promise.all([
    db.engagementEvent.findMany({
      // Everything up to the end of the range: whether a message was a customer's first ever
      // depends on what came before the range.
      where: {
        type: { in: [...MESSAGE_TYPES] },
        contactId: { not: null },
        account: accountReadFilter(user),
        occurredAt: { lt: new Date(range.to.getTime() + 30 * 86_400_000) },
      },
      orderBy: { occurredAt: "asc" },
      take: 20_000,
      select: { contactId: true, type: true, meta: true, occurredAt: true, createdById: true },
    }),
    peopleById(db),
    responseMinutesOf(user.organisationId),
  ]);
  const byContact = new Map<string, TimedMessage[]>();
  for (const e of events) {
    if (!e.contactId) continue;
    const direction = directionOf(e.type, e.meta);
    byContact.set(e.contactId, [
      ...(byContact.get(e.contactId) ?? []),
      { direction, at: e.occurredAt, byId: direction === "out" ? e.createdById : null },
    ]);
  }
  const samples = [...byContact.values()].flatMap((m) => responseSamples(m));
  return {
    fromDay: range.fromDay,
    toDay: range.toDay,
    responseMinutes,
    rows: responseStats(samples, range).map((r) => ({
      ...r,
      name: people.get(r.repId)?.name ?? "Former member",
    })),
    canEditTarget: user.role === "ADMIN",
  };
}
