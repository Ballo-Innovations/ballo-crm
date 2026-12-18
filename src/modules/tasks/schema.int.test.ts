import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { createTestOrg, type TestOrg } from "@/test/tenant";

// E14-01: the follow-up tables. Each belongs to one organisation, a task sits on exactly one
// record and an enrolment is for exactly one person.
const TAG = `e14s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
let orgA: TestOrg;
let orgB: TestOrg;
let rep: SessionUser;
let leadId: string;
let accountId: string;
let contactId: string;
let opportunityId: string;

const due = new Date("2026-12-10T08:00:00Z");
const failed = (p: Promise<unknown>) =>
  p.then(
    () => false,
    () => true,
  );

beforeAll(async () => {
  orgA = await createTestOrg(`${TAG}-a`);
  orgB = await createTestOrg(`${TAG}-b`);
  rep = await orgA.user("rep", "REP");
  const account = await orgA.db.account.create({
    data: { name: `${TAG} Account`, sector: "BANKING", ownerId: rep.id },
  });
  accountId = account.id;
  contactId = (
    await orgA.db.contact.create({ data: { accountId, firstName: "Chanda", lastName: "Test" } })
  ).id;
  leadId = (await orgA.db.lead.create({ data: { company: `${TAG} Lead`, contactName: "Mutale" } }))
    .id;
  opportunityId = (
    await orgA.db.opportunity.create({
      data: { accountId, name: `${TAG} Deal`, amount: 100_00, closeDate: due, ownerId: rep.id },
    })
  ).id;
});

afterAll(async () => {
  await orgB?.remove();
  await orgA?.remove();
});

describe("Task", () => {
  it("is stored on a lead, a deal or an account", async () => {
    for (const subject of [{ leadId }, { opportunityId }, { accountId }]) {
      const task = await orgA.db.task.create({
        data: { title: "Call back", dueAt: due, ownerId: rep.id, ...subject },
      });
      expect(task).toMatchObject({ kind: "TODO", source: "MANUAL", doneAt: null, ...subject });
      expect(task.organisationId).toBe(orgA.id);
    }
  });

  it("is refused with no record or with two", async () => {
    const base = { title: "Nowhere", dueAt: due, ownerId: rep.id };
    expect(await failed(orgA.db.task.create({ data: base }))).toBe(true);
    expect(await failed(orgA.db.task.create({ data: { ...base, leadId, accountId } }))).toBe(true);
    expect(await orgA.db.task.count({ where: { title: "Nowhere" } })).toBe(0);
  });

  it("goes when its record goes", async () => {
    const lead = await orgA.db.lead.create({ data: { company: `${TAG} Gone`, contactName: "X" } });
    await orgA.db.task.create({
      data: { title: "Soon gone", dueAt: due, ownerId: rep.id, leadId: lead.id },
    });
    await orgA.db.lead.delete({ where: { id: lead.id } });
    expect(await orgA.db.task.count({ where: { title: "Soon gone" } })).toBe(0);
  });
});

describe("SequenceEnrolment", () => {
  it("is for a lead or a contact, never both or neither", async () => {
    const sequence = await orgA.db.sequence.create({ data: { name: `${TAG} Welcome` } });
    const sequenceId = sequence.id;
    const ok = await orgA.db.sequenceEnrolment.create({ data: { sequenceId, leadId } });
    expect(ok).toMatchObject({ status: "ACTIVE", currentStep: 0 });
    await orgA.db.sequenceEnrolment.create({ data: { sequenceId, contactId } });
    expect(await failed(orgA.db.sequenceEnrolment.create({ data: { sequenceId } }))).toBe(true);
    expect(
      await failed(orgA.db.sequenceEnrolment.create({ data: { sequenceId, leadId, contactId } })),
    ).toBe(true);
  });
});

describe("the follow-up tables belong to one organisation", () => {
  it("another organisation sees none of them", async () => {
    const template = await orgA.db.messageTemplate.create({
      data: { name: `${TAG} Intro`, channel: "SMS", body: "Hello {{contact.firstName}}" },
    });
    const sequence = await orgA.db.sequence.findFirstOrThrow();
    await orgA.db.sequenceStep.create({
      data: { sequenceId: sequence.id, order: 0, action: "SEND_TEMPLATE", templateId: template.id },
    });
    const enrolment = await orgA.db.sequenceEnrolment.findFirstOrThrow();
    await orgA.db.sequenceEvent.create({
      data: { enrolmentId: enrolment.id, stepOrder: 0, kind: "SENT" },
    });
    const rule = await orgA.db.automationRule.create({
      data: { name: `${TAG} Rule`, trigger: "lead.created", conditions: [], actions: [] },
    });
    expect(rule.enabled).toBe(false);
    await orgA.db.automationRun.create({
      data: { ruleId: rule.id, entity: "Lead", entityId: leadId, status: "OK" },
    });
    await orgA.db.queueSnooze.create({ data: { userId: rep.id, itemKey: `lead:${leadId}` } });

    const counts = (org: TestOrg) =>
      Promise.all([
        org.db.task.count(),
        org.db.messageTemplate.count(),
        org.db.sequence.count(),
        org.db.sequenceStep.count(),
        org.db.sequenceEnrolment.count(),
        org.db.sequenceEvent.count(),
        org.db.automationRule.count(),
        org.db.automationRun.count(),
        org.db.queueSnooze.count(),
      ]);
    expect((await counts(orgA)).every((n) => n > 0)).toBe(true);
    expect(await counts(orgB)).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0]);

    // The same template name is free in another organisation, and taken in this one on the
    // same channel. Names are unique per channel, so another channel may use it.
    await orgB.db.messageTemplate.create({
      data: { name: `${TAG} Intro`, channel: "SMS", body: "Hi" },
    });
    expect(
      await failed(
        orgA.db.messageTemplate.create({
          data: { name: `${TAG} Intro`, channel: "SMS", body: "Hi" },
        }),
      ),
    ).toBe(true);
    expect(
      await failed(
        orgA.db.messageTemplate.create({
          data: { name: `${TAG} Intro`, channel: "EMAIL", subject: "Hi", body: "Hi" },
        }),
      ),
    ).toBe(false);
    // A write that skips the tenant client has no organisation and fails.
    expect(
      await failed(
        db.task.create({ data: { title: "Loose", dueAt: due, ownerId: rep.id, leadId } }),
      ),
    ).toBe(true);
  });
});

describe("existing rows keep working", () => {
  it("a lead can be parked as NURTURE and a member starts with every notification on", async () => {
    const lead = await orgA.db.lead.update({
      where: { id: leadId },
      data: { status: "NURTURE", revisitAt: due, nurtureReason: "Budget next quarter" },
    });
    expect(lead).toMatchObject({ status: "NURTURE", revisitAt: due });
    const membership = await db.membership.findFirstOrThrow({
      where: { userId: rep.id, organisationId: orgA.id },
    });
    expect(membership.notificationsOff).toEqual([]);
  });
});
