import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import type { AppError } from "@/lib/errors";
import type { NarrativeDeps, Transport } from "@/lib/narrative-client";
import { eraseAccount } from "@/modules/cims/mutations";
import type { FileStore } from "@/modules/contracts/storage";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import {
  confirmSummary,
  purgeExpiredRecordings,
  saveConversation,
  saveRecordingSettings,
  type ConversationDeps,
} from "./mutations";
import { getConversation, getRecordingSettings, listConversations, readRecording } from "./queries";
import { CONSENT_NEEDED, RECORDING_OFF } from "./service";
import { MockTranscriptionAdapter } from "./transcription";

// E16-05 against a real database. The object store is an in-memory fake, the transcript comes
// from the mock TranscriptionAdapter and Brutus is a fake transport: no test makes a live call.
const TAG = `cv${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const NOW = new Date("2026-12-07T08:00:00Z");
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;

let org: TestOrg;
let other: TestOrg;
let admin: SessionUser;
let manager: SessionUser;
let rep: SessionUser;
let rep2: SessionUser;
let readonly: SessionUser;
let outsider: SessionUser;
let accountId = "";
let dealId = "";
let ruthId = "";
let bandaId = "";

const objects = new Map<string, Uint8Array>();
const store: FileStore = {
  async put(key, body) {
    objects.set(key, body);
  },
  async get(key) {
    const b = objects.get(key);
    if (!b) throw new Error("missing");
    return b;
  },
  async remove(key) {
    objects.delete(key);
  },
};

const SCRIPT = [
  "Ruth: We need the line before March.",
  "Me: I will send the quote on Friday.",
  "Ruth: The price looks high compared with last year.",
  "Ruth: Peter Banda in finance signs off on this.",
].join("\n");

const SUMMARY = JSON.stringify({
  summary: [
    { text: "They need the line before March", passage: 1 },
    { text: "They agreed to a 36 month contract", passage: 1 },
  ],
  nextSteps: [{ text: "Send the quote on Friday", passage: 2, dueInDays: 3 }],
  objections: [{ text: "The price looks high", passage: 3 }],
  people: [
    { name: "Peter Banda", role: "Finance Director", passage: 4 },
    { name: "Somebody Else", role: "CEO", passage: 2 },
  ],
});

function brutus(text: string | null): Partial<NarrativeDeps> {
  const transport: Transport = async () =>
    text === null
      ? { status: 503, body: null }
      : { status: 200, body: { success: true, data: { text }, metadata: { model: "fake" } } };
  return {
    env: { url: "https://brutus.test", apiKey: "fake-key" },
    transport,
    warn: () => undefined,
  };
}

const deps = (over: Partial<ConversationDeps> = {}): ConversationDeps => ({
  store,
  transcription: new MockTranscriptionAdapter(SCRIPT),
  narrative: brutus(SUMMARY),
  ...over,
});
const audio = (name = "call.mp3") => ({ name, bytes: new TextEncoder().encode("ID3 fake audio") });
const onDeal = (extra: Record<string, unknown> = {}) => ({
  type: "opportunity",
  id: dealId,
  kind: "CALL",
  title: "Pricing call",
  ...extra,
});

beforeAll(async () => {
  org = await createTestOrg(TAG);
  other = await createTestOrg(`${TAG}x`);
  admin = await org.user("adm", "ADMIN");
  manager = await org.user("mgr", "MANAGER");
  rep = await org.user("rep", "REP");
  rep2 = await org.user("rep2", "REP");
  readonly = await org.user("ro", "READONLY");
  outsider = await other.user("adm", "ADMIN");
  accountId = (
    await org.db.account.create({
      data: { name: `${TAG} Kafue Farms`, sector: "RETAIL", ownerId: rep.id },
    })
  ).id;
  dealId = (
    await org.db.opportunity.create({
      data: {
        name: `${TAG} Fibre`,
        accountId,
        ownerId: rep.id,
        amount: 1,
        stage: "PROPOSE",
        closeDate: new Date("2030-06-30"),
      },
    })
  ).id;
  ruthId = (
    await org.db.contact.create({ data: { accountId, firstName: "Ruth", lastName: "Phiri" } })
  ).id;
  bandaId = (
    await org.db.contact.create({ data: { accountId, firstName: "Peter", lastName: "Banda" } })
  ).id;
}, 120_000);

afterAll(async () => {
  await org?.remove();
  await other?.remove();
});

describe("recording settings", () => {
  it("is off until an admin turns it on, audited; a rep cannot", async () => {
    expect(await getRecordingSettings(admin)).toEqual({
      callRecording: false,
      recordingRetentionDays: 365,
    });
    expect(
      (
        await caught(
          saveRecordingSettings(rep, { callRecording: true, recordingRetentionDays: 90 }),
        )
      ).code,
    ).toBe("FORBIDDEN");
    expect(
      (
        await caught(
          saveRecordingSettings(admin, { callRecording: true, recordingRetentionDays: 5 }),
        )
      ).fields,
    ).toEqual({ recordingRetentionDays: "Keep recordings for at least 30 days." });
  });

  it("refuses a recording while recording is off, and keeps nothing", async () => {
    const err = await caught(
      saveConversation(rep, onDeal({ consent: true }), audio(), deps(), NOW),
    );
    expect(err.fields).toEqual({ file: RECORDING_OFF });
    expect(objects.size).toBe(0);
    expect(await org.db.engagementEvent.count({ where: { accountId } })).toBe(0);

    await saveRecordingSettings(admin, { callRecording: true, recordingRetentionDays: 90 });
    const audit = await org.db.auditLog.findFirst({
      where: { entity: "Organisation", entityId: org.id, action: "UPDATE" },
    });
    expect(audit).not.toBeNull();
  });
});

describe("keeping a recording", () => {
  let eventId = "";

  it("refuses a recording unless the other person was told", async () => {
    const err = await caught(saveConversation(rep, onDeal(), audio(), deps(), NOW));
    expect(err.fields).toEqual({ consent: CONSENT_NEEDED });
    expect(
      (await caught(saveConversation(rep, onDeal({ consent: true }), audio("x.pdf"), deps(), NOW)))
        .fields,
    ).toEqual({ file: "Use an audio file: MP3, M4A, WAV, OGG or WebM." });
    expect(objects.size).toBe(0);
  });

  it("keeps the recording under the organisation's prefix, with a transcript and a grounded summary", async () => {
    const saved = await saveConversation(rep, onDeal({ consent: true }), audio(), deps(), NOW);
    expect(saved).toMatchObject({ recording: true, transcript: true, summary: true });
    eventId = saved.eventId;

    const recording = await org.db.callRecording.findUniqueOrThrow({
      where: { engagementEventId: eventId },
    });
    expect(recording.storageKey.startsWith(`org/${org.id}/recordings/`)).toBe(true);
    expect(objects.has(recording.storageKey)).toBe(true);
    expect(recording).toMatchObject({
      mimeType: "audio/mpeg",
      consentRecorded: true,
      uploadedById: rep.id,
    });
    // 90 days from the day it was made.
    expect(recording.expiresAt?.toISOString()).toBe("2027-03-07T08:00:00.000Z");

    const view = await getConversation(rep, eventId, NOW);
    expect(view.transcript?.source).toBe("RECORDING");
    expect(view.transcript?.segments).toHaveLength(4);
    // The line with a number the passage does not have, and the person nobody named, are gone.
    expect(view.summary?.lines).toEqual([{ text: "They need the line before March", segment: 0 }]);
    expect(view.summary?.nextSteps).toEqual([
      { text: "Send the quote on Friday", segment: 1, dueInDays: 3 },
    ]);
    expect(view.summary?.objections).toEqual([{ text: "The price looks high", segment: 2 }]);
    expect(view.summary?.people).toEqual([
      {
        name: "Peter Banda",
        role: "Finance Director",
        segment: 3,
        contactId: bandaId,
        suggestedRole: "ECONOMIC_BUYER",
        alreadyMember: false,
      },
    ]);
    expect(view.summary?.confirmedAt).toBeNull();

    const event = await org.db.engagementEvent.findUniqueOrThrow({ where: { id: eventId } });
    expect(event).toMatchObject({
      type: "CALL",
      title: "Pricing call",
      opportunityId: dealId,
      createdById: rep.id,
      body: "They need the line before March.",
    });
    for (const entity of [
      "EngagementEvent",
      "CallRecording",
      "Transcript",
      "ConversationSummary",
    ]) {
      expect(await org.db.auditLog.count({ where: { entity, actorId: rep.id } }), entity).toBe(1);
    }
  });

  it("creates nothing until the rep confirms, then the tasks and committee members they kept", async () => {
    expect(await org.db.task.count({ where: { opportunityId: dealId } })).toBe(0);
    expect(await org.db.committeeMember.count({ where: { opportunityId: dealId } })).toBe(0);

    expect(
      (
        await caught(
          confirmSummary(rep, {
            eventId,
            tasks: [{ step: 4, title: "Not a suggested step", dueInDays: 1 }],
          }),
        )
      ).code,
    ).toBe("VALIDATION");
    expect((await caught(confirmSummary(readonly, { eventId }))).code).toBe("FORBIDDEN");
    expect((await caught(confirmSummary(rep2, { eventId }))).code).toBe("NOT_FOUND");

    const out = await confirmSummary(
      rep,
      {
        eventId,
        tasks: [{ step: 0, title: "Send Ruth the quote", dueInDays: 3 }],
        members: [{ contactId: bandaId, role: "ECONOMIC_BUYER" }],
      },
      NOW,
    );
    expect(out).toEqual({ eventId, tasks: 1, members: 1 });
    const task = await org.db.task.findFirstOrThrow({ where: { opportunityId: dealId } });
    expect(task).toMatchObject({ title: "Send Ruth the quote", ownerId: rep.id });
    expect(
      await org.db.committeeMember.findFirstOrThrow({ where: { opportunityId: dealId } }),
    ).toMatchObject({ contactId: bandaId, role: "ECONOMIC_BUYER" });

    const view = await getConversation(rep, eventId, NOW);
    expect(view.summary?.confirmedAt).toBe(NOW.toISOString());
    expect(view.summary?.people[0]?.alreadyMember).toBe(true);
    // Confirming twice creates nothing more.
    expect((await caught(confirmSummary(rep, { eventId }))).message).toBe(
      "This summary has already been confirmed.",
    );
    expect(await org.db.task.count({ where: { opportunityId: dealId } })).toBe(1);
  });

  it("plays the recording only to people who can open the account", async () => {
    const played = await readRecording(rep, eventId, store, NOW);
    expect(played.mime).toBe("audio/mpeg");
    expect(new TextDecoder().decode(played.body)).toBe("ID3 fake audio");
    expect((await readRecording(manager, eventId, store, NOW)).mime).toBe("audio/mpeg");
    expect((await readRecording(readonly, eventId, store, NOW)).mime).toBe("audio/mpeg");
    // Another rep does not own the account; another organisation cannot see it at all.
    expect((await caught(readRecording(rep2, eventId, store, NOW))).code).toBe("NOT_FOUND");
    expect((await caught(readRecording(outsider, eventId, store, NOW))).code).toBe("NOT_FOUND");
    expect((await caught(getConversation(rep2, eventId, NOW))).code).toBe("NOT_FOUND");
    expect((await caught(getConversation(outsider, eventId, NOW))).code).toBe("NOT_FOUND");
  });

  it("lists the deal's conversations with what each holds", async () => {
    const view = await listConversations(rep, { type: "opportunity", id: dealId }, NOW);
    expect(view).toMatchObject({ recordingOn: true, retentionDays: 90, canAdd: true });
    expect(view.rows).toEqual([
      {
        eventId,
        kind: "CALL",
        title: "Pricing call",
        occurredAt: NOW.toISOString(),
        hasRecording: true,
        hasTranscript: true,
        summary: "confirmed",
      },
    ]);
    expect(
      (await listConversations(readonly, { type: "account", id: accountId }, NOW)).canAdd,
    ).toBe(false);
    expect(
      (await caught(listConversations(outsider, { type: "opportunity", id: dealId }, NOW))).code,
    ).toBe("NOT_FOUND");
  });
});

describe("pasted notes and failures", () => {
  it("summarises pasted notes for a meeting on an account, with no recording", async () => {
    const saved = await saveConversation(
      rep,
      { type: "account", id: accountId, kind: "MEETING", notes: SCRIPT, contactId: ruthId },
      null,
      deps(),
      NOW,
    );
    expect(saved).toMatchObject({ recording: false, transcript: true, summary: true });
    const view = await getConversation(rep, saved.eventId, NOW);
    expect(view).toMatchObject({ kind: "MEETING", title: "Meeting", opportunityId: null });
    expect(view.recording).toBeNull();
    expect(view.transcript?.source).toBe("PASTED");
    // No deal: committee members cannot be created from here.
    expect(
      (
        await caught(
          confirmSummary(rep, {
            eventId: saved.eventId,
            members: [{ contactId: bandaId, role: "CHAMPION" }],
          }),
        )
      ).message,
    ).toBe("Committee members belong to a deal. Open the deal to add them.");
  });

  it("gives the transcript alone when Brutus fails or no line can be backed", async () => {
    // Each has its own last line: an answer already cached for the same words would be used.
    const tries = [
      brutus(null),
      brutus(JSON.stringify({ summary: [{ text: "They signed for 40 sites", passage: 1 }] })),
    ];
    for (const [i, narrative] of tries.entries()) {
      const saved = await saveConversation(
        rep,
        {
          type: "account",
          id: accountId,
          kind: "CALL",
          notes: `${SCRIPT}\nRuth: Thank you for coming, visit ${i + 1}.`,
        },
        null,
        deps({ narrative }),
        NOW,
      );
      expect(saved).toMatchObject({ transcript: true, summary: false });
      const view = await getConversation(rep, saved.eventId, NOW);
      expect(view.transcript?.segments).toHaveLength(5);
      expect(view.summary).toBeNull();
    }
  });

  it("keeps the recording when it cannot be transcribed, and takes the notes later", async () => {
    const saved = await saveConversation(
      rep,
      onDeal({ consent: true, title: "Untranscribed" }),
      audio("visit.wav"),
      deps({ transcription: new MockTranscriptionAdapter(null) }),
      NOW,
    );
    expect(saved).toMatchObject({ recording: true, transcript: false, summary: false });
    const later = await saveConversation(
      rep,
      { type: "opportunity", id: dealId, eventId: saved.eventId, notes: SCRIPT },
      null,
      deps(),
      NOW,
    );
    expect(later).toMatchObject({ eventId: saved.eventId, transcript: true, summary: true });
    expect(
      (
        await caught(
          saveConversation(
            rep,
            { type: "opportunity", id: dealId, eventId: saved.eventId, notes: SCRIPT },
            null,
            deps(),
            NOW,
          ),
        )
      ).message,
    ).toBe("This conversation already has a transcript.");
  });

  it("needs a recording or notes, and a role that may log engagement", async () => {
    expect(
      (await caught(saveConversation(rep, onDeal({ notes: "Too short" }), null, deps(), NOW)))
        .fields,
    ).toEqual({ notes: "Add a recording, or paste what was said (a few sentences at least)." });
    expect(
      (await caught(saveConversation(readonly, onDeal({ notes: SCRIPT }), null, deps(), NOW))).code,
    ).toBe("FORBIDDEN");
    expect(
      (await caught(saveConversation(rep2, onDeal({ notes: SCRIPT }), null, deps(), NOW))).code,
    ).toBe("NOT_FOUND");
    expect(
      (await caught(saveConversation(outsider, onDeal({ notes: SCRIPT }), null, deps(), NOW))).code,
    ).toBe("NOT_FOUND");
  });
});

describe("retention and erase", () => {
  it("removes recordings past the retention period and leaves the transcript", async () => {
    const before = await org.db.callRecording.findMany({ select: { storageKey: true } });
    expect(before.length).toBe(2);
    // Day 89: nothing goes.
    expect(
      await purgeExpiredRecordings(org.id, new Date(NOW.getTime() + 89 * 86_400_000), store),
    ).toBe(0);
    // A shorter period reaches the recordings already kept.
    await saveRecordingSettings(admin, { callRecording: true, recordingRetentionDays: 30 });
    const removed = await purgeExpiredRecordings(
      org.id,
      new Date(NOW.getTime() + 31 * 86_400_000),
      store,
    );
    expect(removed).toBe(2);
    expect(await org.db.callRecording.count()).toBe(0);
    for (const r of before) expect(objects.has(r.storageKey)).toBe(false);
    expect(await org.db.transcript.count()).toBeGreaterThanOrEqual(4);
    const audit = await org.db.auditLog.findFirst({
      where: { entity: "CallRecording", entityId: "retention", action: "DELETE" },
    });
    expect(audit).not.toBeNull();
  });

  it("does not play a recording that is past its period", async () => {
    const saved = await saveConversation(
      rep,
      onDeal({ consent: true, title: "Short lived" }),
      audio(),
      deps(),
      NOW,
    );
    const late = new Date(NOW.getTime() + 31 * 86_400_000);
    expect((await caught(readRecording(rep, saved.eventId, store, late))).code).toBe("NOT_FOUND");
    expect((await getConversation(rep, saved.eventId, late)).recording).toBeNull();
  });

  it("an account erase removes its recordings, transcripts and summaries", async () => {
    expect(await org.db.callRecording.count()).toBe(1);
    await eraseAccount(admin, accountId, { store });
    expect(await org.db.callRecording.count()).toBe(0);
    expect(await org.db.transcript.count()).toBe(0);
    expect(await org.db.conversationSummary.count()).toBe(0);
    expect([...objects.keys()].filter((k) => k.includes("/recordings/"))).toEqual([]);
  });
});

describe("two organisations", () => {
  it("another organisation's job and settings do not touch this one's recordings", async () => {
    await saveRecordingSettings(admin, { callRecording: true, recordingRetentionDays: 30 });
    const account = await org.db.account.create({
      data: { name: `${TAG} Second`, sector: "RETAIL", ownerId: rep.id },
    });
    const saved = await saveConversation(
      rep,
      { type: "account", id: account.id, kind: "CALL", consent: true },
      audio(),
      deps(),
      NOW,
    );
    const far = new Date(NOW.getTime() + 4000 * 86_400_000);
    expect(await purgeExpiredRecordings(other.id, far, store)).toBe(0);
    expect(await org.db.callRecording.count()).toBe(1);
    expect(await getRecordingSettings(outsider)).toEqual({
      callRecording: false,
      recordingRetentionDays: 365,
    });
    expect((await caught(confirmSummary(outsider, { eventId: saved.eventId }))).code).toBe(
      "NOT_FOUND",
    );
    expect(await other.db.callRecording.count()).toBe(0);
  });
});
