// conversations module - writes (E16-05). Keeps a recording, its transcript and a summary on a
// call or meeting; creates tasks and committee members only when the rep confirms them; removes
// recordings at the end of the retention period and on an account erase. Everything goes
// through tenantDb for one organisation (ADR-005).

import "server-only";

import { randomUUID } from "node:crypto";

import type { Prisma } from "@prisma/client";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { formatFor } from "@/lib/format";
import { generateNarrativeResult } from "@/lib/llm";
import type { NarrativeDeps } from "@/lib/narrative-client";
import { getOrganisationLocale } from "@/lib/organisation";
import { accountReadFilter, assertCan, opportunityReadFilter } from "@/lib/rbac";
import { tenantDb, type TenantClient } from "@/lib/tenant-db";
import { parseInput } from "@/lib/validation";
import { addCommitteeMember } from "@/modules/abm/mutations";
import { fileStore, type FileStore } from "@/modules/contracts/storage";
import { recomputeAccountEngagementScore } from "@/modules/engagement/mutations";
import { createTask } from "@/modules/tasks/mutations";

import {
  acceptSummaryReply,
  checkRecording,
  expiryOf,
  readPeople,
  readSteps,
  recordingAllowed,
  recordingKey,
  segmentsFromText,
  summaryPrompt,
  summaryText,
  type Segment,
  type SummaryDraft,
} from "./service";
import { getTranscriptionAdapter, type TranscriptionAdapter } from "./transcription";
import {
  confirmSchema,
  conversationSchema,
  recordingSettingsSchema,
  type SavedConversation,
  type Subject,
} from "./types";

const DAY = 86_400_000;
const NOTES_MIN = 20;

export type ConversationDeps = {
  store?: FileStore;
  transcription?: TranscriptionAdapter;
  narrative?: Partial<NarrativeDeps>;
};

/** The record as this user may see it, with the account it belongs to. */
export async function subjectOf(user: SessionUser, s: Subject) {
  const db = tenantDb(user.organisationId);
  if (s.type === "account") {
    const a = await db.account.findFirst({
      where: { AND: [accountReadFilter(user), { id: s.id }] },
      select: { id: true, name: true },
    });
    if (!a) throw new AppError("NOT_FOUND", "That record isn't available.");
    return { accountId: a.id, opportunityId: null as string | null, name: a.name };
  }
  const d = await db.opportunity.findFirst({
    where: { AND: [opportunityReadFilter(user), { id: s.id }] },
    select: { id: true, accountId: true, account: { select: { name: true } } },
  });
  if (!d) throw new AppError("NOT_FOUND", "That record isn't available.");
  return { accountId: d.accountId, opportunityId: d.id as string | null, name: d.account.name };
}

/**
 * The summary of a transcript by Brutus, every line checked against the passage it points at
 * (`acceptSummaryReply`). Null when Brutus is off, down or the reply does not stand: the rep
 * then gets the transcript alone. Never throws.
 */
async function summarise(
  organisationId: string,
  eventId: string,
  segments: readonly Segment[],
  about: string,
  deps: Partial<NarrativeDeps> = {},
): Promise<{ draft: SummaryDraft; model: string | null } | null> {
  const prompt = summaryPrompt(segments, about);
  let accepted: SummaryDraft | null = null;
  const out = await generateNarrativeResult(
    organisationId,
    {
      kind: "CALL_SUMMARY",
      refId: eventId,
      prompt,
      task: { kind: "draft", instructions: prompt },
      fallback: "{}",
      accept: (reply) => {
        const result = acceptSummaryReply(reply, segments);
        accepted = result?.draft ?? null;
        // The reply itself is cached, so a later read passes the same check again.
        return result
          ? { ok: true, text: reply.trim() }
          : { ok: false, reason: "no line points at a passage" };
      },
    },
    deps,
  );
  if (out.template) return null;
  // A cached reply was checked when it was stored; check it again all the same.
  const draft = accepted ?? acceptSummaryReply(out.text, segments)?.draft ?? null;
  return draft ? { draft, model: "brutus" } : null;
}

/**
 * Keeps a call or meeting: a recording (only where the organisation has recording on and the
 * rep confirms the other person was told), or pasted notes, or both. The transcript comes from
 * the notes, else from the recording through the TranscriptionAdapter; Brutus then drafts a
 * summary. With no transcript the recording is kept and the rep can paste notes later.
 */
export async function saveConversation(
  user: SessionUser,
  raw: unknown,
  file: { name: string; bytes: Uint8Array } | null,
  deps: ConversationDeps = {},
  now: Date = new Date(),
): Promise<SavedConversation> {
  assertCan(user, "engagement.log");
  const input = parseInput(conversationSchema, raw);
  const subject = await subjectOf(user, input);
  const db = tenantDb(user.organisationId);
  const store = deps.store ?? fileStore;

  if (!file && input.notes.length < NOTES_MIN) {
    const message = "Add a recording, or paste what was said (a few sentences at least).";
    throw new AppError("VALIDATION", message, { notes: message });
  }
  let mime: string | null = null;
  let retentionDays = 365;
  if (file) {
    const org = await db.organisation.findUnique({
      where: { id: user.organisationId },
      select: { callRecording: true, recordingRetentionDays: true },
    });
    const allowed = recordingAllowed({
      organisationOn: org?.callRecording ?? false,
      consent: input.consent,
    });
    if (!allowed.ok) {
      throw new AppError("VALIDATION", allowed.reason, { [allowed.field]: allowed.reason });
    }
    const check = checkRecording({ name: file.name, size: file.bytes.byteLength });
    if (!check.ok) throw new AppError("VALIDATION", check.reason, { file: check.reason });
    mime = check.mime;
    retentionDays = org?.recordingRetentionDays ?? retentionDays;
  }

  // The engagement: one already on the record, or a new one.
  let found = input.eventId;
  if (found) {
    const existing = await db.engagementEvent.findFirst({
      where: {
        id: found,
        accountId: subject.accountId,
        type: { in: ["CALL", "MEETING"] },
      },
      select: {
        id: true,
        callRecording: { select: { id: true } },
        transcript: { select: { id: true } },
      },
    });
    if (!existing) throw new AppError("NOT_FOUND", "That call or meeting isn't available.");
    if (existing.transcript) {
      throw new AppError("VALIDATION", "This conversation already has a transcript.");
    }
    if (file && existing.callRecording) {
      throw new AppError("VALIDATION", "This conversation already has a recording.", {
        file: "This conversation already has a recording.",
      });
    }
  } else {
    if (input.contactId) {
      const contact = await db.contact.findFirst({
        where: { id: input.contactId, accountId: subject.accountId },
        select: { id: true },
      });
      if (!contact) {
        throw new AppError("VALIDATION", "Pick a contact at this account.", {
          contactId: "Pick a contact at this account.",
        });
      }
    }
    const title = input.title || (input.kind === "CALL" ? "Call" : "Meeting");
    const created = await withAudit(
      {
        actor: user,
        entity: "EngagementEvent",
        entityId: (e: { id: string }) => e.id,
        action: "CREATE",
        after: (e: { id: string }) => ({ id: e.id, type: input.kind, title }),
      },
      () =>
        db.$transaction(async (tx) => {
          const event = await tx.engagementEvent.create({
            data: {
              accountId: subject.accountId,
              opportunityId: subject.opportunityId,
              contactId: input.contactId,
              type: input.kind,
              title,
              occurredAt: now,
              createdById: user.id,
              meta: { captured: true },
            },
            select: { id: true },
          });
          await recomputeAccountEngagementScore(tx, subject.accountId, { now });
          return event;
        }),
    );
    found = created.id;
  }
  const eventId: string = found;

  // The recording: the object first, then its row; a failed row takes the object back out.
  if (file && mime) {
    const key = recordingKey(user.organisationId, randomUUID());
    await store.put(key, file.bytes, mime);
    try {
      await withAudit(
        {
          actor: user,
          entity: "CallRecording",
          entityId: (r: { id: string }) => r.id,
          action: "CREATE",
          after: (r: { id: string }) => ({
            id: r.id,
            engagementEventId: eventId,
            sizeBytes: file.bytes.byteLength,
            consentRecorded: true,
          }),
        },
        () =>
          db.callRecording.create({
            data: {
              engagementEventId: eventId,
              storageKey: key,
              mimeType: mime,
              sizeBytes: file.bytes.byteLength,
              consentRecorded: true,
              uploadedById: user.id,
              createdAt: now,
              expiresAt: expiryOf(now, retentionDays),
            },
            select: { id: true },
          }),
      );
    } catch (err) {
      await store.remove(key).catch(() => undefined);
      throw err;
    }
  }

  // The transcript: the rep's own notes when there are some, else the recording's words.
  let segments: Segment[] = [];
  let source: "PASTED" | "RECORDING" = "PASTED";
  let language = "en";
  if (input.notes.length >= NOTES_MIN) {
    segments = segmentsFromText(input.notes);
  } else if (file && mime) {
    source = "RECORDING";
    const heard = await getTranscriptionAdapter(user.organisationId, deps.transcription)
      .transcribe({ bytes: file.bytes, mime })
      .catch(() => null);
    segments = heard?.segments ?? [];
    language = heard?.language ?? language;
  }
  if (segments.length === 0) {
    return { eventId, recording: file !== null, transcript: false, summary: false };
  }
  await withAudit(
    {
      actor: user,
      entity: "Transcript",
      entityId: (t: { id: string }) => t.id,
      action: "CREATE",
      after: (t: { id: string }) => ({ id: t.id, engagementEventId: eventId, source }),
    },
    () =>
      db.transcript.create({
        data: {
          engagementEventId: eventId,
          segments: segments as unknown as Prisma.InputJsonArray,
          language,
          source,
        },
        select: { id: true },
      }),
  );

  const summary = await summarise(
    user.organisationId,
    eventId,
    segments,
    subject.name,
    deps.narrative,
  );
  if (!summary) {
    return { eventId, recording: file !== null, transcript: true, summary: false };
  }
  const text = summaryText(summary.draft.summary);
  await withAudit(
    {
      actor: user,
      entity: "ConversationSummary",
      entityId: (s: { id: string }) => s.id,
      action: "CREATE",
      after: (s: { id: string }) => ({ id: s.id, engagementEventId: eventId }),
    },
    () =>
      db.$transaction(async (tx) => {
        const row = await tx.conversationSummary.create({
          data: {
            engagementEventId: eventId,
            summary: text,
            nextSteps: summary.draft.nextSteps as unknown as Prisma.InputJsonArray,
            objections: summary.draft.objections as unknown as Prisma.InputJsonArray,
            peopleNamed: summary.draft.people as unknown as Prisma.InputJsonArray,
            lines: summary.draft.summary as unknown as Prisma.InputJsonArray,
            model: summary.model,
          },
          select: { id: true },
        });
        // The timeline shows the summary under the call or meeting.
        await tx.engagementEvent.updateMany({
          where: { id: eventId, body: null },
          data: { body: text },
        });
        return row;
      }),
  );
  return { eventId, recording: file !== null, transcript: true, summary: true };
}

/**
 * The rep has checked the summary. Creates the tasks and committee members they kept, each
 * through its own module (role checks and audit rows included), then marks the summary
 * confirmed: only confirmed summaries feed the risk rules (E16-06). Nothing is created before.
 */
export async function confirmSummary(user: SessionUser, raw: unknown, now: Date = new Date()) {
  assertCan(user, "engagement.log");
  const input = parseInput(confirmSchema, raw);
  const db = tenantDb(user.organisationId);
  const event = await db.engagementEvent.findFirst({
    where: { id: input.eventId, account: accountReadFilter(user) },
    select: {
      id: true,
      accountId: true,
      opportunityId: true,
      conversationSummary: {
        select: { id: true, nextSteps: true, peopleNamed: true, confirmedAt: true },
      },
    },
  });
  const summary = event?.conversationSummary;
  if (!event || !summary) throw new AppError("NOT_FOUND", "That summary isn't available.");
  if (summary.confirmedAt) {
    throw new AppError("VALIDATION", "This summary has already been confirmed.");
  }
  const steps = readSteps(summary.nextSteps);
  if (input.tasks.some((t) => t.step >= steps.length)) {
    throw new AppError("VALIDATION", "Pick tasks from the suggested next steps.");
  }
  if (input.members.length > 0 && !event.opportunityId) {
    throw new AppError(
      "VALIDATION",
      "Committee members belong to a deal. Open the deal to add them.",
    );
  }
  if (input.members.length > readPeople(summary.peopleNamed).length) {
    throw new AppError("VALIDATION", "Pick committee members from the people named.");
  }

  const fmt = formatFor(await getOrganisationLocale(user.organisationId));
  const subject = event.opportunityId
    ? { type: "opportunity", id: event.opportunityId }
    : { type: "account", id: event.accountId };
  for (const t of input.tasks) {
    await createTask(user, subject, {
      title: t.title,
      dueDate: fmt.isoDate(new Date(now.getTime() + t.dueInDays * DAY)),
    });
  }
  let members = 0;
  if (event.opportunityId) {
    const already = await db.committeeMember.findMany({
      where: { opportunityId: event.opportunityId },
      select: { contactId: true },
    });
    const taken = new Set(already.map((m) => m.contactId));
    for (const m of input.members) {
      if (taken.has(m.contactId)) continue;
      await addCommitteeMember(user, event.opportunityId, { contactId: m.contactId, role: m.role });
      taken.add(m.contactId);
      members += 1;
    }
  }
  await withAudit(
    {
      actor: user,
      entity: "ConversationSummary",
      entityId: summary.id,
      action: "UPDATE",
      before: { confirmedAt: null },
      after: { confirmedAt: now, tasks: input.tasks.length, members },
    },
    () =>
      db.conversationSummary.update({
        where: { id: summary.id },
        data: { confirmedAt: now, confirmedById: user.id },
        select: { id: true },
      }),
  );
  // The confirmed summary now feeds the deal's risk flags (E16-06); a failure there is logged
  // and never undoes the confirm.
  if (event.opportunityId) {
    try {
      const { refreshRiskFlags } = await import("@/modules/dealrisk/mutations");
      await refreshRiskFlags(db, now, { opportunityId: event.opportunityId });
    } catch (err) {
      process.stderr.write(`[conversations] risk flags: ${String(err)}\n`);
    }
  }
  return { eventId: event.id, tasks: input.tasks.length, members };
}

/**
 * Removes the recordings whose retention period has ended: the stored file, then its row. The
 * transcript and summary stay on the timeline. Run by the nightly job for each organisation.
 */
export async function purgeExpiredRecordings(
  organisationId: string,
  now: Date = new Date(),
  store: Pick<FileStore, "remove"> = fileStore,
): Promise<number> {
  const db = tenantDb(organisationId);
  const due = await db.callRecording.findMany({
    where: { expiresAt: { lte: now } },
    select: { id: true, storageKey: true },
    take: 500,
  });
  if (due.length === 0) return 0;
  return withAudit<number>(
    {
      actor: null,
      organisationId,
      entity: "CallRecording",
      entityId: "retention",
      action: "DELETE",
      after: (removed: number) => ({ removed, reason: "retention" }),
    },
    async () => {
      let removed = 0;
      for (const r of due) {
        // A file that will not go is tried again tomorrow; its row stays so it is not orphaned.
        const gone = await store
          .remove(r.storageKey)
          .then(() => true)
          .catch(() => false);
        if (!gone) continue;
        await db.callRecording.delete({ where: { id: r.id }, select: { id: true } });
        removed += 1;
      }
      return removed;
    },
  );
}

/**
 * Data-protection erase (E8-05): an account's recordings, transcripts and summaries all go,
 * from the store and from the tables. Returns how many recordings were removed.
 */
export async function eraseAccountConversations(
  db: TenantClient,
  accountId: string,
  store: Pick<FileStore, "remove"> = fileStore,
): Promise<number> {
  const on = { engagementEvent: { accountId } };
  const recordings = await db.callRecording.findMany({
    where: on,
    select: { id: true, storageKey: true },
  });
  for (const r of recordings) await store.remove(r.storageKey);
  await db.callRecording.deleteMany({ where: { id: { in: recordings.map((r) => r.id) } } });
  await db.conversationSummary.deleteMany({ where: on });
  await db.transcript.deleteMany({ where: on });
  return recordings.length;
}

/**
 * Turns recording on or off for the organisation and sets how long recordings are kept. ADMIN.
 * A new period applies to the recordings already kept, counted from the day each was made.
 */
export async function saveRecordingSettings(user: SessionUser, raw: unknown) {
  assertCan(user, "admin.manage");
  const input = parseInput(recordingSettingsSchema, raw);
  const db = tenantDb(user.organisationId);
  const before = await db.organisation.findUnique({
    where: { id: user.organisationId },
    select: { callRecording: true, recordingRetentionDays: true },
  });
  if (!before) throw new AppError("NOT_FOUND", "That organisation isn't available.");
  await withAudit(
    {
      actor: user,
      entity: "Organisation",
      entityId: user.organisationId,
      action: "UPDATE",
      before,
      after: input,
    },
    async () => {
      await db.organisation.update({
        where: { id: user.organisationId },
        data: input,
        select: { id: true },
      });
      if (input.recordingRetentionDays !== before.recordingRetentionDays) {
        const kept = await db.callRecording.findMany({
          select: { id: true, createdAt: true },
          take: 5000,
        });
        for (const r of kept) {
          await db.callRecording.update({
            where: { id: r.id },
            data: { expiresAt: expiryOf(r.createdAt, input.recordingRetentionDays) },
            select: { id: true },
          });
        }
      }
    },
  );
  return input;
}
