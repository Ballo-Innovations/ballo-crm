// conversations module - reads (E16-05). Every read goes through tenantDb (ADR-005) and through
// the reader's own view of the account: a recording is only played to someone who can open it.

import "server-only";

import type { SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { accountReadFilter, assertCan, can } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";
import { parseInput } from "@/lib/validation";
import { fileStore, type ObjectStore } from "@/modules/contracts/storage";

import { subjectOf } from "./mutations";
import { isExpired, matchPeople, readLines, readPeople, readSegments, readSteps } from "./service";
import {
  subjectSchema,
  type ConversationDetail,
  type ConversationKind,
  type ConversationsView,
} from "./types";

const KINDS = ["CALL", "MEETING"] as const;

/** The calls and meetings on an account or a deal, newest first, and what each one holds. */
export async function listConversations(
  user: SessionUser,
  raw: unknown,
  now: Date = new Date(),
): Promise<ConversationsView> {
  assertCan(user, "records.view");
  const subject = await subjectOf(user, parseInput(subjectSchema, raw));
  const db = tenantDb(user.organisationId);
  const [org, events] = await Promise.all([
    db.organisation.findUnique({
      where: { id: user.organisationId },
      select: { callRecording: true, recordingRetentionDays: true },
    }),
    db.engagementEvent.findMany({
      where: {
        type: { in: [...KINDS] },
        ...(subject.opportunityId
          ? { opportunityId: subject.opportunityId }
          : { accountId: subject.accountId }),
      },
      orderBy: { occurredAt: "desc" },
      take: 30,
      select: {
        id: true,
        type: true,
        title: true,
        occurredAt: true,
        callRecording: { select: { expiresAt: true } },
        transcript: { select: { id: true } },
        conversationSummary: { select: { confirmedAt: true } },
      },
    }),
  ]);
  return {
    recordingOn: org?.callRecording ?? false,
    retentionDays: org?.recordingRetentionDays ?? 365,
    canAdd: can(user, "engagement.log"),
    rows: events.map((e) => ({
      eventId: e.id,
      kind: e.type as ConversationKind,
      title: e.title,
      occurredAt: e.occurredAt.toISOString(),
      hasRecording: e.callRecording !== null && !isExpired(e.callRecording.expiresAt, now),
      hasTranscript: e.transcript !== null,
      summary: !e.conversationSummary
        ? "none"
        : e.conversationSummary.confirmedAt
          ? "confirmed"
          : "draft",
    })),
  };
}

/** One call or meeting: its recording, transcript and summary, with the people matched. */
export async function getConversation(
  user: SessionUser,
  eventId: string,
  now: Date = new Date(),
): Promise<ConversationDetail> {
  assertCan(user, "records.view");
  const db = tenantDb(user.organisationId);
  const event = await db.engagementEvent.findFirst({
    where: { id: String(eventId), type: { in: [...KINDS] }, account: accountReadFilter(user) },
    select: {
      id: true,
      type: true,
      title: true,
      occurredAt: true,
      accountId: true,
      opportunityId: true,
      callRecording: { select: { mimeType: true, sizeBytes: true, expiresAt: true } },
      transcript: { select: { segments: true, source: true } },
      conversationSummary: {
        select: {
          lines: true,
          nextSteps: true,
          objections: true,
          peopleNamed: true,
          model: true,
          confirmedAt: true,
        },
      },
    },
  });
  if (!event) throw new AppError("NOT_FOUND", "That call or meeting isn't available.");
  const [contacts, members] = await Promise.all([
    db.contact.findMany({
      where: { accountId: event.accountId },
      select: { id: true, firstName: true, lastName: true },
      orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
      take: 200,
    }),
    event.opportunityId
      ? db.committeeMember.findMany({
          where: { opportunityId: event.opportunityId },
          select: { contactId: true },
        })
      : Promise.resolve([]),
  ]);
  const rec = event.callRecording;
  const s = event.conversationSummary;
  return {
    eventId: event.id,
    kind: event.type as ConversationKind,
    title: event.title,
    occurredAt: event.occurredAt.toISOString(),
    opportunityId: event.opportunityId,
    recording:
      rec && !isExpired(rec.expiresAt, now)
        ? {
            mime: rec.mimeType,
            sizeBytes: rec.sizeBytes,
            expiresAt: rec.expiresAt?.toISOString() ?? null,
          }
        : null,
    transcript: event.transcript
      ? { segments: readSegments(event.transcript.segments), source: event.transcript.source }
      : null,
    summary: s
      ? {
          lines: readLines(s.lines),
          nextSteps: readSteps(s.nextSteps),
          objections: readLines(s.objections),
          people: matchPeople(
            readPeople(s.peopleNamed),
            contacts,
            members.map((m) => m.contactId),
          ),
          byBrutus: s.model !== "template",
          confirmedAt: s.confirmedAt?.toISOString() ?? null,
        }
      : null,
    contacts: contacts.map((c) => ({ id: c.id, name: `${c.firstName} ${c.lastName}`.trim() })),
    canEdit: can(user, "engagement.log"),
  };
}

/**
 * A recording's bytes for the playback route, only for someone who can open the account it is
 * on. There is no public link, and a recording past its retention period is not played.
 */
export async function readRecording(
  user: SessionUser,
  eventId: string,
  store: Pick<ObjectStore, "get"> = fileStore,
  now: Date = new Date(),
): Promise<{ mime: string; body: Uint8Array }> {
  assertCan(user, "records.view");
  const db = tenantDb(user.organisationId);
  const recording = await db.callRecording.findFirst({
    where: {
      engagementEventId: String(eventId),
      engagementEvent: { account: accountReadFilter(user) },
    },
    select: { storageKey: true, mimeType: true, expiresAt: true },
  });
  if (!recording || isExpired(recording.expiresAt, now)) {
    throw new AppError("NOT_FOUND", "That recording isn't available.");
  }
  return { mime: recording.mimeType, body: await store.get(recording.storageKey) };
}

/** Settings, Data protection: whether recordings are kept, and for how long. ADMIN. */
export async function getRecordingSettings(
  user: SessionUser,
): Promise<{ callRecording: boolean; recordingRetentionDays: number }> {
  assertCan(user, "admin.manage");
  const org = await tenantDb(user.organisationId).organisation.findUnique({
    where: { id: user.organisationId },
    select: { callRecording: true, recordingRetentionDays: true },
  });
  return {
    callRecording: org?.callRecording ?? false,
    recordingRetentionDays: org?.recordingRetentionDays ?? 365,
  };
}
