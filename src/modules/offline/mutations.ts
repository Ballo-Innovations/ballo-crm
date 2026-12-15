// offline module - writes (E21-19): what a person did with no signal, sent when it is back.
// Each item is written by the module that owns it, with that module's own checks and audit, as
// the person who queued it and in their organisation (ADR-005). An item is written once however
// often it is sent; a record that changed or went away meanwhile comes back as a conflict.

import "server-only";

import { Prisma } from "@prisma/client";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { formatFor } from "@/lib/format";
import { getOrganisationLocale } from "@/lib/organisation";
import { accountReadFilter, assertCan } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";
import { parseInput } from "@/lib/validation";
import { saveCapture } from "@/modules/capture/mutations";
import { logEngagementEvent } from "@/modules/engagement/mutations";
import { checkInPerson } from "@/modules/events/mutations";
import { leadReadFilter } from "@/modules/pipeline/queries";
import { canEditLead } from "@/modules/pipeline/service";

import { appendNote, happenedAt, noteTitle, notesChanged, statusForError } from "./service";
import {
  syncItemSchema,
  syncRequestSchema,
  type SyncItem,
  type SyncResult,
  type SyncStatus,
} from "./types";

/** A claim this old was left by a request that died: the item may be tried again. */
const STALE_CLAIM_MS = 2 * 60_000;

type Outcome = { status: SyncStatus; message: string | null; current?: string | null };
const synced = (message: string | null = null): Outcome => ({ status: "SYNCED", message });

async function writeEngagement(
  user: SessionUser,
  item: Extract<SyncItem, { kind: "ENGAGEMENT" }>,
  now: Date,
): Promise<Outcome> {
  assertCan(user, "engagement.log");
  const p = item.payload;
  const account = await tenantDb(user.organisationId).account.findFirst({
    where: { AND: [accountReadFilter(user), { id: p.accountId }] },
    select: { id: true },
  });
  if (!account) throw new AppError("NOT_FOUND", "That record is no longer available to you.");
  await logEngagementEvent(
    user,
    {
      type: p.type,
      accountId: p.accountId,
      contactId: p.contactId,
      title: p.title,
      date: p.date,
      body: p.body,
    },
    now,
  );
  return synced();
}

async function writeLeadNote(
  user: SessionUser,
  item: Extract<SyncItem, { kind: "NOTE" }>,
  now: Date,
): Promise<Outcome> {
  assertCan(user, "records.edit");
  const { subject, text, base, keepBoth } = item.payload;
  const db = tenantDb(user.organisationId);
  const lead = await db.lead.findFirst({
    where: { AND: [await leadReadFilter(user), { id: subject.id }] },
    select: { id: true, notes: true, ownerId: true, status: true },
  });
  if (!lead) throw new AppError("NOT_FOUND", "That record is no longer available to you.");
  if (lead.status === "CONVERTED") {
    throw new AppError("CONFLICT", "This lead was converted while you were offline.");
  }
  if (!canEditLead(user, { ownerId: lead.ownerId })) {
    throw new AppError("FORBIDDEN", "Only the lead's owner or a manager can change it.");
  }
  if (!keepBoth && notesChanged(base, lead.notes)) {
    return {
      status: "CONFLICT",
      message: "Someone changed these notes while you were offline.",
      current: lead.notes,
    };
  }
  const fmt = formatFor(await getOrganisationLocale(user.organisationId));
  const stamp = `${fmt.date(happenedAt(new Date(item.queuedAt), now))}, ${user.name}`;
  const notes = appendNote(lead.notes, text, stamp);
  if (notes === null) {
    throw new AppError("VALIDATION", "The lead's notes are full: shorten them, then add this.");
  }
  await withAudit(
    {
      actor: user,
      entity: "Lead",
      entityId: lead.id,
      action: "UPDATE",
      before: { notes: lead.notes },
      after: { notes },
    },
    () => db.lead.update({ where: { id: lead.id }, data: { notes }, select: { id: true } }),
  );
  return synced();
}

async function writeNote(
  user: SessionUser,
  item: Extract<SyncItem, { kind: "NOTE" }>,
  now: Date,
): Promise<Outcome> {
  const { subject, text } = item.payload;
  if (subject.type === "lead") return writeLeadNote(user, item, now);
  await saveCapture(
    user,
    {
      type: subject.type,
      id: subject.id,
      kind: "NOTE",
      title: noteTitle(text),
      summary: text,
      transcript: "",
      tasks: [],
      stage: null,
    },
    now,
  );
  return synced();
}

async function writeCheckIn(
  user: SessionUser,
  item: Extract<SyncItem, { kind: "CHECK_IN" }>,
  now: Date,
): Promise<Outcome> {
  assertCan(user, "engagement.log");
  const { eventId, contactId } = item.payload;
  const on = await tenantDb(user.organisationId).eventAttendance.findFirst({
    where: { eventId, contactId },
    select: { status: true, checkedInAt: true },
  });
  if (on?.status === "ATTENDED") {
    const fmt = formatFor(await getOrganisationLocale(user.organisationId));
    return synced(
      on.checkedInAt ? `Already checked in at ${fmt.time(on.checkedInAt)}.` : "Already checked in.",
    );
  }
  await checkInPerson(user, eventId, contactId, happenedAt(new Date(item.queuedAt), now));
  return synced();
}

function write(user: SessionUser, item: SyncItem, now: Date): Promise<Outcome> {
  if (item.kind === "ENGAGEMENT") return writeEngagement(user, item, now);
  if (item.kind === "NOTE") return writeNote(user, item, now);
  return writeCheckIn(user, item, now);
}

const isDuplicate = (err: unknown) =>
  err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";

/**
 * One item. Null means "no answer yet": it is being written by another request, or something
 * failed that has nothing to do with the item, and the device keeps it for the next try.
 */
async function syncOne(user: SessionUser, item: SyncItem, now: Date): Promise<SyncResult | null> {
  const db = tenantDb(user.organisationId);
  const mine = { userId: user.id, clientId: item.clientId };
  const earlier = await db.offlineSync.findFirst({
    where: mine,
    select: { id: true, status: true, message: true, createdAt: true },
  });
  if (earlier && earlier.status !== "PENDING") {
    return {
      clientId: item.clientId,
      status: earlier.status as SyncStatus,
      message: earlier.message,
    };
  }
  let claimId: string;
  if (earlier) {
    if (now.getTime() - earlier.createdAt.getTime() < STALE_CLAIM_MS) return null;
    await db.offlineSync.update({ where: { id: earlier.id }, data: { createdAt: now } });
    claimId = earlier.id;
  } else {
    try {
      const claim = await db.offlineSync.create({
        data: { ...mine, kind: item.kind, queuedAt: new Date(item.queuedAt), createdAt: now },
        select: { id: true },
      });
      claimId = claim.id;
    } catch (err) {
      if (isDuplicate(err)) return null;
      throw err;
    }
  }
  const release = () => db.offlineSync.deleteMany({ where: { id: claimId } });
  let outcome: Outcome;
  try {
    outcome = await write(user, item, now);
  } catch (err) {
    const status = err instanceof AppError ? statusForError(err.code) : "RETRY";
    if (status === "RETRY" || !(err instanceof AppError)) {
      await release();
      if (!(err instanceof AppError)) {
        process.stderr.write(`[offline] ${item.kind} ${item.clientId} failed: ${String(err)}\n`);
      }
      return null;
    }
    const detail = err.fields ? Object.values(err.fields)[0] : undefined;
    outcome = { status, message: detail ?? err.message };
  }
  if (outcome.status === "CONFLICT") {
    // Not final: the person may send it again once they have decided.
    await release();
  } else {
    await db.offlineSync.update({
      where: { id: claimId },
      data: { status: outcome.status, message: outcome.message },
    });
  }
  return { clientId: item.clientId, ...outcome };
}

/**
 * Sends a device's queue. Items go one after another, in the order they were made. The whole
 * request is refused when it was queued by someone else than the person signed in.
 */
export async function syncOffline(
  user: SessionUser,
  raw: unknown,
  now: Date = new Date(),
): Promise<{ results: SyncResult[] }> {
  const { identity, items } = parseInput(syncRequestSchema, raw);
  if (identity.userId !== user.id || identity.organisationId !== user.organisationId) {
    throw new AppError(
      "CONFLICT",
      "These were saved by someone else, or in another workspace. Sign in as them to send them.",
    );
  }
  const results: SyncResult[] = [];
  for (const rawItem of items) {
    const parsed = syncItemSchema.safeParse(rawItem);
    if (!parsed.success) {
      const clientId = (rawItem as { clientId?: unknown } | null)?.clientId;
      results.push({
        clientId: typeof clientId === "string" ? clientId : "",
        status: "REJECTED",
        message: parsed.error.issues[0]?.message ?? "That item can't be read.",
      });
      continue;
    }
    const result = await syncOne(user, parsed.data, now);
    if (result) results.push(result);
  }
  return { results };
}
