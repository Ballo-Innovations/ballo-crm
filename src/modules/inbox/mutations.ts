// inbox module - writes (E14-09, E21-11): taking, giving, closing and reopening a contact's
// conversation, the "writing a reply" mark, and the organisation's response time. Everything
// goes through tenantDb for the user's organisation (ADR-005) and the account read filter, so
// nobody takes a conversation on an account they cannot see.

import "server-only";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { db as rootDb } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { accountReadFilter, assertCan, assertRole, can } from "@/lib/rbac";
import { tenantDb, type TenantClient } from "@/lib/tenant-db";
import { parseInput } from "@/lib/validation";
import { createNotification } from "@/modules/notifications/mutations";

import { canAssign, checkClaim, mayRelease, otherReplying } from "./service";
import {
  assignSchema,
  claimSchema,
  closeSchema,
  presenceSchema,
  responseTimeSchema,
  type Person,
} from "./types";

const STATE = { id: true, contactId: true, assigneeId: true, assignedAt: true, closedAt: true };

/** The contact, when the user may see its account. */
async function contactFor(db: TenantClient, user: SessionUser, contactId: string) {
  const contact = await db.contact.findFirst({
    where: { id: contactId, account: accountReadFilter(user) },
    select: { id: true, firstName: true, lastName: true },
  });
  if (!contact) throw new AppError("NOT_FOUND", "That conversation isn't available.");
  return { id: contact.id, name: `${contact.firstName} ${contact.lastName}`.trim() };
}

async function stateOf(db: TenantClient, contactId: string) {
  return db.inboxThread.findFirst({ where: { contactId }, select: STATE });
}

async function nameOf(db: TenantClient, userId: string): Promise<string> {
  const m = await db.membership.findFirst({
    where: { userId },
    select: { user: { select: { name: true } } },
  });
  return m?.user.name ?? "Someone else";
}

type Saved = { id: string; contactId: string; assigneeId: string | null };

async function saveAssignee(
  db: TenantClient,
  user: SessionUser,
  contactId: string,
  before: Awaited<ReturnType<typeof stateOf>>,
  assigneeId: string | null,
  now: Date,
): Promise<Saved> {
  return withAudit<Saved>(
    {
      actor: user,
      entity: "InboxThread",
      entityId: (t) => t.id,
      action: before ? "UPDATE" : "CREATE",
      before: before ?? undefined,
      after: (t: Saved) => t,
    },
    () =>
      db.inboxThread.upsert({
        where: {
          organisationId_contactId: { organisationId: user.organisationId, contactId },
        },
        create: { contactId, assigneeId, assignedAt: assigneeId ? now : null },
        update: { assigneeId, assignedAt: assigneeId ? now : null },
        select: { id: true, contactId: true, assigneeId: true },
      }),
  );
}

/**
 * Takes a conversation for yourself. One that someone else holds is not taken from under them
 * (a manager or admin may); the error names who has it.
 */
export async function claimThread(user: SessionUser, raw: unknown, now: Date = new Date()) {
  assertCan(user, "engagement.log");
  const { contactId } = parseInput(claimSchema, raw);
  const db = tenantDb(user.organisationId);
  await contactFor(db, user, contactId);
  const before = await stateOf(db, contactId);
  const check = checkClaim({ assigneeId: before?.assigneeId ?? null }, user);
  if (!check.ok) {
    throw new AppError(
      "CONFLICT",
      `${await nameOf(db, before?.assigneeId ?? "")} already has this conversation.`,
    );
  }
  if (before?.assigneeId === user.id) return { contactId, assigneeId: user.id };
  const saved = await saveAssignee(db, user, contactId, before, user.id, now);
  return { contactId, assigneeId: saved.assigneeId };
}

/**
 * Gives a conversation to someone, or back to Unassigned (null). Managers and admins give it
 * to any active member who may send messages; anyone may let go of their own.
 */
export async function assignThread(user: SessionUser, raw: unknown, now: Date = new Date()) {
  assertCan(user, "engagement.log");
  const { contactId, assigneeId } = parseInput(assignSchema, raw);
  const db = tenantDb(user.organisationId);
  const contact = await contactFor(db, user, contactId);
  const before = await stateOf(db, contactId);
  const current = { assigneeId: before?.assigneeId ?? null };
  if (assigneeId === null) {
    if (current.assigneeId === null) return { contactId, assigneeId: null };
    if (!mayRelease(current, user)) {
      throw new AppError("FORBIDDEN", "Only its owner or a manager can unassign a conversation.");
    }
  } else if (assigneeId === user.id) {
    return claimThread(user, { contactId }, now);
  } else {
    if (!canAssign(user.role)) {
      throw new AppError("FORBIDDEN", "Only a manager or admin can give a conversation away.");
    }
    const member = await db.membership.findFirst({
      where: { userId: assigneeId, active: true },
      select: { role: true },
    });
    if (!member || !can({ role: member.role }, "engagement.log")) {
      throw new AppError("VALIDATION", "Choose someone on the team who can send messages.", {
        assigneeId: "Choose someone on the team who can send messages.",
      });
    }
  }
  if (assigneeId === current.assigneeId) return { contactId, assigneeId };
  const saved = await saveAssignee(db, user, contactId, before, assigneeId, now);
  if (assigneeId) {
    await createNotification(
      user.organisationId,
      {
        userId: assigneeId,
        kind: "MESSAGE_RECEIVED",
        title: `Conversation given to you: ${contact.name}`,
        body: `${user.name} gave you this conversation.`,
        href: `/messages?c=${contactId}`,
      },
      user.id,
    );
  }
  return { contactId, assigneeId: saved.assigneeId };
}

/** Closes a conversation, or reopens it. A message after it was closed reopens it by itself. */
export async function setThreadClosed(user: SessionUser, raw: unknown, now: Date = new Date()) {
  assertCan(user, "engagement.log");
  const { contactId, closed } = parseInput(closeSchema, raw);
  const db = tenantDb(user.organisationId);
  await contactFor(db, user, contactId);
  const before = await stateOf(db, contactId);
  const saved = await withAudit(
    {
      actor: user,
      entity: "InboxThread",
      entityId: (t: { id: string }) => t.id,
      action: before ? "UPDATE" : "CREATE",
      before: before ?? undefined,
      after: (t: Record<string, unknown>) => t,
    },
    () =>
      db.inboxThread.upsert({
        where: {
          organisationId_contactId: { organisationId: user.organisationId, contactId },
        },
        create: { contactId, closedAt: closed ? now : null },
        update: { closedAt: closed ? now : null },
        select: { id: true, contactId: true, closedAt: true },
      }),
  );
  return { contactId, closedAt: saved.closedAt };
}

/**
 * "I am writing a reply" (or have stopped), sent every few seconds while the message box has
 * text. Returns who else is writing here now. Not audited: it is a mark that lapses in
 * seconds, and nobody else's mark is overwritten while it is fresh.
 */
export async function markReplying(
  user: SessionUser,
  raw: unknown,
  now: Date = new Date(),
): Promise<{ replying: Person | null }> {
  assertCan(user, "engagement.log");
  const { contactId, typing } = parseInput(presenceSchema, raw);
  const db = tenantDb(user.organisationId);
  await contactFor(db, user, contactId);
  const row = await db.inboxThread.findFirst({
    where: { contactId },
    select: { id: true, replyingById: true, replyingAt: true },
  });
  const other = row ? otherReplying(row, user.id, now) : null;
  if (typing && !other) {
    await db.inboxThread.upsert({
      where: { organisationId_contactId: { organisationId: user.organisationId, contactId } },
      create: { contactId, replyingById: user.id, replyingAt: now },
      update: { replyingById: user.id, replyingAt: now },
      select: { id: true },
    });
  } else if (!typing && row?.replyingById === user.id) {
    await db.inboxThread.update({
      where: { id: row.id },
      data: { replyingById: null, replyingAt: null },
      select: { id: true },
    });
  }
  return { replying: other ? { id: other, name: await nameOf(db, other) } : null };
}

/**
 * After a reply is sent: a conversation nobody had becomes the sender's, and their "writing"
 * mark is cleared. Never throws; a reply must not fail because of the inbox.
 */
export async function afterReply(
  organisationId: string,
  userId: string,
  contactId: string,
  now: Date = new Date(),
): Promise<void> {
  try {
    const db = tenantDb(organisationId);
    const row = await db.inboxThread.findFirst({
      where: { contactId },
      select: { id: true, assigneeId: true, replyingById: true },
    });
    if (!row) {
      await db.inboxThread.create({ data: { contactId, assigneeId: userId, assignedAt: now } });
      return;
    }
    await db.inboxThread.update({
      where: { id: row.id },
      data: {
        ...(row.assigneeId === null && { assigneeId: userId, assignedAt: now }),
        ...(row.replyingById === userId && { replyingById: null, replyingAt: null }),
      },
      select: { id: true },
    });
  } catch (err) {
    process.stderr.write(`[inbox] after reply to ${contactId}: ${String(err)}\n`);
  }
}

/** The organisation's response time: past it, a waiting customer shows as overdue. Admins. */
export async function saveResponseTime(user: SessionUser, raw: unknown) {
  assertRole(user, ["ADMIN"]);
  const { minutes } = parseInput(responseTimeSchema, raw);
  const before = await rootDb.organisation.findUnique({
    where: { id: user.organisationId },
    select: { inboxResponseMinutes: true },
  });
  await withAudit(
    {
      actor: user,
      entity: "Organisation",
      entityId: user.organisationId,
      action: "UPDATE",
      before: before ?? undefined,
      after: { inboxResponseMinutes: minutes },
    },
    () =>
      rootDb.organisation.update({
        where: { id: user.organisationId },
        data: { inboxResponseMinutes: minutes },
        select: { id: true },
      }),
  );
  return { minutes };
}
