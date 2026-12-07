import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import type { Transport } from "@/lib/narrative-client";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { draftCapture, saveCapture, transcribeVoiceNote } from "./mutations";

// E21-09: a call or meeting captured on a deal or account. Brutus transcribes and drafts (fake
// transports here); nothing is saved until the person confirms; then the engagement keeps the
// text, the tasks are filed and the stage moves. Another organisation can do none of it.
const TAG = `cp${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const env = { url: "https://brutus.test", apiKey: "test-key" };
const TEXT =
  "Met Ruth at their office. She liked the plan and wants a written proposal by Friday. I will send it on Wednesday.";
let org: TestOrg;
let other: TestOrg;
let rep: SessionUser;
let otherRep: SessionUser;
let accountId = "";
let dealId = "";
let proposalKey = "";

const reply =
  (text: string): Transport =>
  async () => ({
    status: 200,
    body: { success: true, data: { text }, metadata: { model: "fake" } },
  });
const transcriber = (text: string | null) => ({
  env,
  transport: (async () =>
    text === null
      ? { status: 503, body: {} }
      : { status: 200, body: { success: true, data: { text } } }) as Transport,
  budget: { take: async () => true },
  store: { find: async () => null, save: async () => {} },
  warn: () => {},
});

beforeAll(async () => {
  org = await createTestOrg(TAG);
  other = await createTestOrg(`${TAG}o`);
  rep = await org.user("rep", "MANAGER");
  otherRep = await other.user("rep", "MANAGER");
  accountId = (
    await org.db.account.create({
      data: { name: "Mwansa Holdings", sector: "RETAIL", ownerId: rep.id },
    })
  ).id;
  const deal = await org.db.opportunity.create({
    data: {
      name: "Season pass",
      accountId,
      ownerId: rep.id,
      amount: 100_00,
      closeDate: new Date("2027-07-01"),
    },
  });
  dealId = deal.id;
  const stages = await org.db.pipelineStage.findMany({ orderBy: { order: "asc" } });
  proposalKey = stages.find(
    (s) => s.key !== deal.stage && s.probability > 0 && s.probability < 1,
  )!.key;
}, 120_000);

afterAll(async () => {
  await org.remove();
  await other.remove();
}, 60_000);

describe("call and meeting capture (E21-09)", () => {
  it("transcribes a voice note through Brutus, or says it could not", async () => {
    const audio = `data:audio/webm;base64,${Buffer.from("fake").toString("base64")}`;
    expect(await transcribeVoiceNote(rep, { audio }, transcriber(TEXT))).toBe(TEXT);
    expect(await transcribeVoiceNote(rep, { audio }, transcriber(null))).toBeNull();
    const webm = `data:video/webm;base64,${Buffer.from("fake").toString("base64")}`;
    expect(await transcribeVoiceNote(rep, { audio: webm }, transcriber(TEXT))).toBe(TEXT);
    await expect(
      transcribeVoiceNote(rep, { audio: "data:image/png;base64,AAAA" }, transcriber(TEXT)),
    ).rejects.toMatchObject({ code: "VALIDATION" });
  });

  it("drafts a summary, tasks and a stage from Brutus, saving nothing yet", async () => {
    const stage = (await org.db.pipelineStage.findFirstOrThrow({ where: { key: proposalKey } }))
      .name;
    const out = await draftCapture(
      rep,
      { type: "opportunity", id: dealId, text: TEXT },
      {
        env,
        transport: reply(
          JSON.stringify({
            type: "MEETING",
            title: "Meeting with Ruth",
            summary: "Ruth liked the plan and wants a written proposal by Friday.",
            tasks: [{ title: "Send the proposal", dueInDays: 2 }],
            stage,
          }),
        ),
        warn: () => {},
      },
    );
    expect(out.source).toBe("ai");
    expect(out.draft).toMatchObject({ type: "MEETING", stage: proposalKey });
    expect(out.draft.tasks).toEqual([{ title: "Send the proposal", dueInDays: 2 }]);
    expect(await org.db.engagementEvent.count()).toBe(0);
    expect(await org.db.task.count()).toBe(0);
  });

  it("falls back to the words alone when Brutus is down", async () => {
    const out = await draftCapture(
      rep,
      { type: "account", id: accountId, text: `${TEXT} Down.` },
      {
        env,
        transport: async () => {
          throw new Error("down");
        },
        warn: () => {},
      },
    );
    expect(out.source).toBe("rules");
    expect(out.draft.tasks).toEqual([{ title: "I will send it on Wednesday", dueInDays: 1 }]);
  });

  it("saves what the person confirmed: the engagement with its text, tasks and stage", async () => {
    const now = new Date("2027-05-10T08:00:00Z");
    await saveCapture(
      rep,
      {
        type: "opportunity",
        id: dealId,
        kind: "MEETING",
        title: "Meeting with Ruth",
        summary: "Ruth wants a written proposal by Friday.",
        transcript: TEXT,
        tasks: [{ title: "Send the proposal", dueInDays: 2 }],
        stage: proposalKey,
      },
      now,
    );
    const event = await org.db.engagementEvent.findFirstOrThrow({
      where: { opportunityId: dealId },
    });
    expect(event).toMatchObject({
      type: "MEETING",
      body: "Ruth wants a written proposal by Friday.",
    });
    expect(event.meta).toEqual({ captured: true, transcript: TEXT });
    const task = await org.db.task.findFirstOrThrow({ where: { opportunityId: dealId } });
    expect(task.title).toBe("Send the proposal");
    expect((await org.db.opportunity.findUniqueOrThrow({ where: { id: dealId } })).stage).toBe(
      proposalKey,
    );
    expect(await org.db.auditLog.count({ where: { entity: "EngagementEvent" } })).toBe(1);
  });

  it("refuses a stage that is not open", async () => {
    await expect(
      saveCapture(rep, {
        type: "opportunity",
        id: dealId,
        kind: "CALL",
        title: "Call",
        summary: "Quick call.",
        stage: "CLOSED_WON",
      }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
  });

  it("another organisation can neither draft nor save on these records", async () => {
    await expect(
      draftCapture(otherRep, { type: "opportunity", id: dealId, text: TEXT }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      saveCapture(otherRep, {
        type: "account",
        id: accountId,
        kind: "CALL",
        title: "x",
        summary: "y",
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await other.db.engagementEvent.count()).toBe(0);
  });
});
