import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import type { AppError } from "@/lib/errors";
import type { Transport } from "@/lib/narrative-client";
import {
  enrolByTrigger,
  enrolInSequence,
  listSequences,
  runDueSequenceSteps,
  saveSequence,
  stopSequencesOnReply,
} from "@/modules/campaigns/sequences";
import { getStageConfig } from "@/modules/pipeline/queries";
import { dncKeysFor } from "@/modules/privacy/service";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { draftJourneyFromWords } from "./mutations";

// E21-14 against a real database: people enter a journey by a trigger or by hand; a step can
// branch on a reply or a status; a person leaves on a reply, a stage change or an opt-out; a
// tick that runs twice does each step once; Brutus drafts and nothing is saved; and nothing
// crosses between organisations. No message is sent: the steps here create tasks.
const TAG = `jr${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
// Monday 7 December 2026, midday in Lusaka: a working day, outside quiet hours.
const T0 = new Date("2026-12-07T10:00:00Z");
const day = (n: number) => new Date(T0.getTime() + n * 86_400_000);
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;
const env = { url: "https://brutus.test", apiKey: "test-key" };
const brutus =
  (reply: unknown): Transport =>
  async () => ({
    status: 200,
    body: {
      success: true,
      data: { text: typeof reply === "string" ? reply : JSON.stringify(reply) },
      metadata: { model: "fake" },
    },
  });
const deps = (reply: unknown) => ({ env, transport: brutus(reply), warn: () => {} });

let org: TestOrg;
let other: TestOrg;
let manager: SessionUser;
let rep: SessionUser;
let outsider: SessionUser;
let n = 0;

const task = (title: string, waitDays = 0) => ({
  waitDays,
  action: "CREATE_TASK",
  taskTitle: title,
  taskKind: "CALL",
});

async function lead(o: TestOrg, owner: SessionUser | null, phone?: string) {
  n += 1;
  return (
    await o.db.lead.create({
      data: {
        company: `${TAG} Lead ${n}`,
        contactName: `Person ${n}`,
        ownerId: owner?.id ?? null,
        phone: phone ?? null,
      },
      select: { id: true },
    })
  ).id;
}

const enrolment = (o: TestOrg, leadId: string) =>
  o.db.sequenceEnrolment.findFirst({
    where: { leadId },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      status: true,
      stoppedReason: true,
      currentStep: true,
      nextRunAt: true,
      stageAtEntry: true,
      enrolledById: true,
      repliedAt: true,
    },
  });
const tasksFor = (o: TestOrg, leadId: string) =>
  o.db.task.findMany({ where: { leadId }, orderBy: { title: "asc" }, select: { title: true } });

/** A new organisation, so each scenario's tick sees only its own journey. */
async function scene(suffix: string) {
  const o = await createTestOrg(`${TAG}${suffix}`);
  const boss = await o.user("boss", "MANAGER", null);
  const seller = await o.user("seller", "REP", null);
  return { o, boss, seller };
}

beforeAll(async () => {
  org = await createTestOrg(TAG);
  other = await createTestOrg(`${TAG}x`);
  manager = await org.user("mgr", "MANAGER", null);
  rep = await org.user("rep", "REP", null);
  outsider = await other.user("out", "MANAGER", null);
}, 60_000);

afterAll(async () => {
  await org.remove();
  await other.remove();
}, 60_000);

describe("building a journey", () => {
  it("saves the trigger, the exits and a branch, and reads them back", async () => {
    const { id } = await saveSequence(manager, {
      name: `${TAG} Welcome`,
      trigger: "LEAD_CREATED",
      stopOnReply: false,
      stopOnStage: true,
      steps: [
        task("Call the new lead"),
        { waitDays: 2, action: "BRANCH", branchOn: "REPLIED", branchTo: null },
        task("Second call", 1),
      ],
    });
    const row = (await listSequences(manager)).find((s) => s.id === id);
    expect(row).toMatchObject({
      trigger: "LEAD_CREATED",
      triggerValue: null,
      stopOnReply: false,
      stopOnStage: true,
    });
    expect(row?.steps.map((s) => s.action)).toEqual(["CREATE_TASK", "BRANCH", "CREATE_TASK"]);
    expect(row?.steps[1]).toMatchObject({ branchOn: "REPLIED", branchToOrder: null });
    await org.db.sequence.update({ where: { id }, data: { active: false } });
  });

  it("refuses a branch that jumps backwards, a stage that is not ours and a rep", async () => {
    const base = { name: `${TAG} Bad`, steps: [task("Call")] };
    const back = await caught(
      saveSequence(manager, {
        ...base,
        steps: [task("Call"), { waitDays: 0, action: "BRANCH", branchOn: "REPLIED", branchTo: 0 }],
      }),
    );
    expect(back.code).toBe("VALIDATION");
    expect(back.message).toContain("later step");
    const stage = await caught(
      saveSequence(manager, { ...base, trigger: "DEAL_STAGE", triggerValue: "NOT_A_STAGE" }),
    );
    expect(stage.code).toBe("VALIDATION");
    const status = await caught(
      saveSequence(manager, { ...base, trigger: "LEAD_STATUS", triggerValue: "CONVERTED" }),
    );
    expect(status.code).toBe("VALIDATION");
    expect((await caught(saveSequence(rep, base))).code).toBe("FORBIDDEN");
  });
});

describe("entering by a trigger", () => {
  it("a new lead enters, as its owner, and the first step runs once", async () => {
    const { o, boss, seller } = await scene("a");
    try {
      await saveSequence(boss, {
        name: "New leads",
        trigger: "LEAD_CREATED",
        steps: [task("Call the new lead"), task("Call again", 2)],
      });
      const id = await lead(o, seller);
      expect(await enrolByTrigger(o.id, { kind: "LEAD_CREATED", leadId: id }, T0)).toBe(1);
      // The same event again does not enter them twice.
      expect(await enrolByTrigger(o.id, { kind: "LEAD_CREATED", leadId: id }, T0)).toBe(0);
      expect(await enrolment(o, id)).toMatchObject({
        status: "ACTIVE",
        enrolledById: seller.id,
        stageAtEntry: "NEW",
      });

      expect(await runDueSequenceSteps(o.id, T0)).toBe(1);
      // A second tick at the same moment does nothing: the next step is two working days away.
      expect(await runDueSequenceSteps(o.id, T0)).toBe(0);
      expect((await tasksFor(o, id)).map((t) => t.title)).toEqual([
        expect.stringContaining("Call the new lead"),
      ]);
      expect(await runDueSequenceSteps(o.id, day(1))).toBe(0);
      expect(await runDueSequenceSteps(o.id, day(2))).toBe(1);
      expect(await tasksFor(o, id)).toHaveLength(2);
      expect((await enrolment(o, id))?.status).toBe("DONE");
    } finally {
      await o.remove();
    }
  });

  it("a lead with no owner runs as the person who built the journey; a suggested lead waits", async () => {
    const { o, boss } = await scene("b");
    try {
      await saveSequence(boss, {
        name: "New leads",
        trigger: "LEAD_CREATED",
        steps: [task("Call")],
      });
      const pool = await lead(o, null);
      expect(await enrolByTrigger(o.id, { kind: "LEAD_CREATED", leadId: pool }, T0)).toBe(1);
      expect((await enrolment(o, pool))?.enrolledById).toBe(boss.id);
      const suggested = await lead(o, null);
      await o.db.lead.update({ where: { id: suggested }, data: { status: "SUGGESTED" } });
      expect(await enrolByTrigger(o.id, { kind: "LEAD_CREATED", leadId: suggested }, T0)).toBe(0);
    } finally {
      await o.remove();
    }
  });

  it("a lead status and a deal stage start only the journeys that name them", async () => {
    const { o, boss, seller } = await scene("c");
    try {
      const stages = (await getStageConfig(o.db)).map((s) => String(s.stage));
      const [first, second] = [stages[0]!, stages[1]!];
      await saveSequence(boss, {
        name: "Qualified leads",
        trigger: "LEAD_STATUS",
        triggerValue: "QUALIFIED",
        steps: [task("Book a demo")],
      });
      await saveSequence(boss, {
        name: "Deals at stage two",
        trigger: "DEAL_STAGE",
        triggerValue: second,
        steps: [task("Send the proposal")],
      });
      const id = await lead(o, seller);
      expect(
        await enrolByTrigger(o.id, { kind: "LEAD_STATUS", status: "CONTACTED", leadId: id }, T0),
      ).toBe(0);
      await o.db.lead.update({ where: { id }, data: { status: "QUALIFIED" } });
      expect(
        await enrolByTrigger(o.id, { kind: "LEAD_STATUS", status: "QUALIFIED", leadId: id }, T0),
      ).toBe(1);
      expect((await enrolment(o, id))?.stageAtEntry).toBe("QUALIFIED");

      const account = await o.db.account.create({
        data: { name: `${TAG} Deal Co`, sector: "RETAIL", ownerId: seller.id },
      });
      const contact = await o.db.contact.create({
        data: {
          accountId: account.id,
          firstName: "Ruth",
          lastName: "Banda",
          phone: "+260971000009",
        },
      });
      const deal = await o.db.opportunity.create({
        data: {
          accountId: account.id,
          name: `${TAG} Deal`,
          amount: 100_000,
          stage: first,
          ownerId: seller.id,
          closeDate: new Date("2027-06-30T00:00:00Z"),
        },
      });
      expect(
        await enrolByTrigger(
          o.id,
          { kind: "DEAL_STAGE", stage: first, opportunityId: deal.id },
          T0,
        ),
      ).toBe(0);
      await o.db.opportunity.update({ where: { id: deal.id }, data: { stage: second } });
      expect(
        await enrolByTrigger(
          o.id,
          { kind: "DEAL_STAGE", stage: second, opportunityId: deal.id },
          T0,
        ),
      ).toBe(1);
      const entered = await o.db.sequenceEnrolment.findFirst({
        where: { contactId: contact.id },
        select: { stageAtEntry: true, opportunityId: true, enrolledById: true },
      });
      expect(entered).toEqual({
        stageAtEntry: second,
        opportunityId: deal.id,
        enrolledById: seller.id,
      });
    } finally {
      await o.remove();
    }
  });
});

describe("branching", () => {
  it("a reply sends the person down the branch; silence carries on", async () => {
    const { o, boss, seller } = await scene("d");
    try {
      const { id: journeyId } = await saveSequence(boss, {
        name: "Reply branch",
        stopOnReply: false,
        steps: [
          task("First call"),
          { waitDays: 1, action: "BRANCH", branchOn: "REPLIED", branchTo: 3 },
          task("Chase: no reply", 0),
          task("Thank them for replying", 0),
        ],
      });
      const quiet = await lead(o, seller);
      const chatty = await lead(o, seller);
      expect(
        await enrolInSequence(
          seller,
          { sequenceId: journeyId, audience: "leads", ids: [quiet, chatty] },
          T0,
        ),
      ).toEqual({ enrolled: 2, skipped: 0 });
      expect(await runDueSequenceSteps(o.id, T0)).toBe(2);

      // One replies: the journey goes on, and the reply is kept.
      expect(await stopSequencesOnReply(o.id, { leadId: chatty }, day(0.5))).toBe(1);
      expect(await enrolment(o, chatty)).toMatchObject({ status: "ACTIVE" });
      expect((await enrolment(o, chatty))?.repliedAt).not.toBeNull();

      // The branch, then the step each was sent to.
      expect(await runDueSequenceSteps(o.id, day(1))).toBe(2);
      expect(await runDueSequenceSteps(o.id, day(1))).toBe(2);
      expect(await runDueSequenceSteps(o.id, day(1))).toBe(1);
      expect(await runDueSequenceSteps(o.id, day(1))).toBe(0);

      const quietTasks = (await tasksFor(o, quiet)).map((t) => t.title).join(" | ");
      expect(quietTasks).toContain("Chase: no reply");
      // Silence carries on through every later step.
      expect(quietTasks).toContain("Thank them for replying");
      const chattyTasks = (await tasksFor(o, chatty)).map((t) => t.title).join(" | ");
      expect(chattyTasks).toContain("Thank them for replying");
      expect(chattyTasks).not.toContain("Chase: no reply");

      const row = (await listSequences(boss)).find((s) => s.id === journeyId);
      expect(row?.steps[1]).toMatchObject({ branchedYes: 1, branchedNo: 1 });
    } finally {
      await o.remove();
    }
  });

  it("a branch on a lead status with no target ends the journey for those it holds for", async () => {
    const { o, boss, seller } = await scene("e");
    try {
      const { id: journeyId } = await saveSequence(boss, {
        name: "Status branch",
        steps: [
          {
            waitDays: 0,
            action: "BRANCH",
            branchOn: "LEAD_STATUS",
            branchValue: "QUALIFIED",
            branchTo: null,
          },
          task("Keep nurturing"),
        ],
      });
      const cold = await lead(o, seller);
      const hot = await lead(o, seller);
      await enrolInSequence(
        seller,
        { sequenceId: journeyId, audience: "leads", ids: [cold, hot] },
        T0,
      );
      await o.db.lead.update({ where: { id: hot }, data: { status: "QUALIFIED" } });
      expect(await runDueSequenceSteps(o.id, T0)).toBe(2);
      expect((await enrolment(o, hot))?.status).toBe("DONE");
      expect((await enrolment(o, cold))?.status).toBe("ACTIVE");
      expect(await runDueSequenceSteps(o.id, T0)).toBe(1);
      expect(await tasksFor(o, hot)).toHaveLength(0);
      expect(await tasksFor(o, cold)).toHaveLength(1);
    } finally {
      await o.remove();
    }
  });
});

describe("leaving", () => {
  it("a reply ends a journey that ends on replies", async () => {
    const { o, boss, seller } = await scene("f");
    try {
      const { id: journeyId } = await saveSequence(boss, {
        name: "Stops on reply",
        steps: [task("Call"), task("Call again", 1)],
      });
      const id = await lead(o, seller);
      await enrolInSequence(seller, { sequenceId: journeyId, audience: "leads", ids: [id] }, T0);
      await runDueSequenceSteps(o.id, T0);
      await stopSequencesOnReply(o.id, { leadId: id }, day(0.5));
      expect(await enrolment(o, id)).toMatchObject({ status: "STOPPED", stoppedReason: "Replied" });
      expect(await runDueSequenceSteps(o.id, day(3))).toBe(0);
      expect(await tasksFor(o, id)).toHaveLength(1);
    } finally {
      await o.remove();
    }
  });

  it("a stage change ends a journey that says so, and not one that does not", async () => {
    const { o, boss, seller } = await scene("g");
    try {
      const strict = await saveSequence(boss, {
        name: "Leaves on stage",
        stopOnStage: true,
        steps: [task("Call"), task("Call again", 1)],
      });
      const loose = await saveSequence(boss, {
        name: "Stays",
        steps: [task("Call"), task("Call again", 1)],
      });
      const a = await lead(o, seller);
      const b = await lead(o, seller);
      await enrolInSequence(seller, { sequenceId: strict.id, audience: "leads", ids: [a] }, T0);
      await enrolInSequence(seller, { sequenceId: loose.id, audience: "leads", ids: [b] }, T0);
      expect(await runDueSequenceSteps(o.id, T0)).toBe(2);
      await o.db.lead.updateMany({ where: { id: { in: [a, b] } }, data: { status: "CONTACTED" } });
      expect(await runDueSequenceSteps(o.id, day(1))).toBe(2);
      expect(await enrolment(o, a)).toMatchObject({
        status: "STOPPED",
        stoppedReason: "Stage changed",
      });
      expect((await enrolment(o, b))?.status).toBe("DONE");
      expect(await tasksFor(o, a)).toHaveLength(1);
      expect(await tasksFor(o, b)).toHaveLength(2);
    } finally {
      await o.remove();
    }
  });

  it("someone on the do-not-contact list leaves before the step, whatever the journey says", async () => {
    const { o, boss, seller } = await scene("h");
    try {
      const { id: journeyId } = await saveSequence(boss, {
        name: "Opt-out",
        stopOnReply: false,
        steps: [task("Call"), task("Call again", 1)],
      });
      const phone = "+260971555010";
      const id = await lead(o, seller, phone);
      await enrolInSequence(seller, { sequenceId: journeyId, audience: "leads", ids: [id] }, T0);
      await runDueSequenceSteps(o.id, T0);
      const [key] = dncKeysFor({ phone });
      await o.db.doNotContact.create({ data: { kind: key!.kind, value: key!.value } });
      expect(await runDueSequenceSteps(o.id, day(1))).toBe(1);
      expect(await enrolment(o, id)).toMatchObject({
        status: "STOPPED",
        stoppedReason: "Opted out",
      });
      expect(await tasksFor(o, id)).toHaveLength(1);
      const stopped = await o.db.sequenceEvent.findFirst({
        where: { kind: "STOPPED" },
        select: { detail: true },
      });
      expect(stopped?.detail).toBe("Opted out");
    } finally {
      await o.remove();
    }
  });
});

describe("a journey from a sentence", () => {
  it("drafts it from the organisation's own templates and saves nothing", async () => {
    const template = await org.db.messageTemplate.create({
      data: { name: `${TAG} Welcome SMS`, channel: "SMS", body: "Hi" },
    });
    const before = await org.db.sequence.count();
    const out = await draftJourneyFromWords(
      manager,
      { sentence: `${TAG} When a lead arrives send the welcome, then call if they stay quiet` },
      deps({
        journey: {
          name: "Welcome new leads",
          description: "Text, then call if quiet",
          trigger: "LEAD_CREATED",
          stopOnReply: false,
          steps: [
            { waitDays: 0, action: "SEND_TEMPLATE", templateId: template.id },
            { waitDays: 3, action: "BRANCH", branchOn: "REPLIED", branchTo: null },
            { waitDays: 0, action: "CREATE_TASK", taskTitle: "Call them" },
          ],
        },
      }),
    );
    expect(out.kind).toBe("journey");
    if (out.kind !== "journey") return;
    expect(out.lines).toEqual([
      "A lead enters when it arrives",
      `1. Straight away: send ${TAG} Welcome SMS`,
      "2. After 3 working days: if they have replied, end the journey; otherwise carry on",
      '3. Straight away: create a task, "Call them"',
      "People leave when they opt out",
    ]);
    expect(await org.db.sequence.count()).toBe(before);
    // What it drafted is what the builder saves.
    const saved = await saveSequence(manager, { ...out.journey, name: `${TAG} From Brutus` });
    expect(saved.id).toBeTruthy();
    await org.db.sequence.update({ where: { id: saved.id }, data: { active: false } });
  });

  it("refuses a draft that names a template we do not have, and says when Brutus cannot", async () => {
    const invented = await draftJourneyFromWords(
      manager,
      { sentence: `${TAG} Send the birthday template to every new lead` },
      deps({
        journey: {
          name: "Birthdays",
          trigger: "LEAD_CREATED",
          steps: [{ waitDays: 0, action: "SEND_TEMPLATE", templateId: "tpl_invented" }],
        },
      }),
    );
    expect(invented).toEqual({ kind: "unavailable" });
    const cannot = await draftJourneyFromWords(
      manager,
      { sentence: `${TAG} Post a printed letter to every customer each month` },
      deps({ journey: null, cannot: "Journeys cannot post letters." }),
    );
    expect(cannot).toEqual({ kind: "cannot", reason: "Journeys cannot post letters." });
  });

  it("is unavailable with no key, needs a real sentence, and is for managers", async () => {
    expect(
      await draftJourneyFromWords(
        manager,
        { sentence: `${TAG} Chase every new lead twice in a week` },
        { env: { url: "https://brutus.test", apiKey: undefined }, warn: () => {} },
      ),
    ).toEqual({ kind: "unavailable" });
    expect((await caught(draftJourneyFromWords(manager, { sentence: "Hi" }))).code).toBe(
      "VALIDATION",
    );
    expect(
      (await caught(draftJourneyFromWords(rep, { sentence: "Chase every new lead twice" }))).code,
    ).toBe("FORBIDDEN");
  });
});

describe("isolation (ADR-005)", () => {
  it("another organisation's journeys take none of our leads, and theirs cannot be listed or used", async () => {
    const theirs = await saveSequence(outsider, {
      name: `${TAG} Theirs`,
      trigger: "LEAD_CREATED",
      steps: [task("Their call")],
    });
    const ours = await lead(org, rep);
    // Our organisation has no active journey on new leads: their journey must not match.
    expect(await enrolByTrigger(org.id, { kind: "LEAD_CREATED", leadId: ours }, T0)).toBe(0);
    // Their organisation cannot enrol our lead by naming it.
    expect(await enrolByTrigger(other.id, { kind: "LEAD_CREATED", leadId: ours }, T0)).toBe(0);
    expect(await enrolment(org, ours)).toBeNull();
    expect((await listSequences(manager)).some((s) => s.id === theirs.id)).toBe(false);
    expect(
      (
        await caught(
          enrolInSequence(rep, { sequenceId: theirs.id, audience: "leads", ids: [ours] }, T0),
        )
      ).code,
    ).toBe("NOT_FOUND");
    expect(await runDueSequenceSteps(other.id, T0)).toBe(0);
    expect(await org.db.task.count({ where: { leadId: ours } })).toBe(0);
  });
});
