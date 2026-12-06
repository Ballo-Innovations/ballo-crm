import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { acceptNextAction, dismissNextAction } from "./mutations";
import { getNextAction } from "./queries";

// E21-06: the next best action on leads, accounts and deals, built from real records. Accept
// files the task, dismiss is remembered and the next suggestion shows, a rep only sees their
// own records, and nothing crosses organisations.
const TAG = `nb${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const NOW = new Date("2027-05-10T08:00:00Z");
const ago = (d: number) => new Date(NOW.getTime() - d * 24 * 60 * 60 * 1000);
let org: TestOrg;
let other: TestOrg;
let manager: SessionUser;
let rep: SessionUser;
let otherManager: SessionUser;
let leadId = "";
let accountId = "";
let dealId = "";

beforeAll(async () => {
  org = await createTestOrg(TAG, `${TAG} Stars`);
  other = await createTestOrg(`${TAG}o`);
  manager = await org.user("mgr", "MANAGER", `${TAG}-a`);
  rep = await org.user("rep", "REP", `${TAG}-b`);
  otherManager = await other.user("mgr", "MANAGER", `${TAG}-o`);

  // A lead we wrote to 5 days ago, who has not answered.
  const lead = await org.db.lead.create({
    data: {
      company: "Banda family",
      contactName: "Peter Banda",
      phone: "+260977000222",
      sector: "RETAIL",
      ownerId: manager.id,
      status: "CONTACTED",
      createdAt: ago(10),
    },
  });
  leadId = lead.id;
  await org.db.leadMessage.create({
    data: { leadId, channel: "WHATSAPP", direction: "OUT", body: "Hello", sentAt: ago(5) },
  });

  // An account whose contract ends in 40 days, and which also has an unanswered email.
  const account = await org.db.account.create({
    data: { name: "Mwansa Holdings", sector: "RETAIL", ownerId: manager.id },
  });
  accountId = account.id;
  await org.db.contact.create({
    data: { accountId, firstName: "Ruth", lastName: "Mwansa", email: "ruth@example.org" },
  });
  const template = await org.db.contractTemplate.create({ data: { name: "MSA", body: "x" } });
  await org.db.contract.create({
    data: {
      accountId,
      templateId: template.id,
      title: "MSA",
      status: "ACTIVE",
      annualValue: 100_00,
      startDate: ago(325),
      endDate: new Date(NOW.getTime() + 40 * 24 * 60 * 60 * 1000),
      mergeData: {},
    },
  });
  await org.db.engagementEvent.create({
    data: { accountId, type: "EMAIL_OUT", title: "Renewal", occurredAt: ago(4) },
  });

  // A deal 30 days in its stage.
  const deal = await org.db.opportunity.create({
    data: {
      name: "Season pass",
      accountId,
      ownerId: manager.id,
      amount: 100_00,
      closeDate: new Date("2027-07-01"),
      createdAt: ago(40),
    },
  });
  dealId = deal.id;
  await org.db.stageChange.create({
    data: { opportunityId: dealId, fromStage: null, toStage: deal.stage, at: ago(30) },
  });
}, 120_000);

afterAll(async () => {
  await org.remove();
  await other.remove();
}, 60_000);

describe("next best action (E21-06)", () => {
  it("a lead with no reply gets a nudge drafted in the organisation's words", async () => {
    const a = await getNextAction(manager, "lead", leadId, NOW);
    expect(a).toMatchObject({
      rule: "noReply",
      reason: "No reply in 5 days.",
      to: { phone: "+260977000222", email: null },
    });
    expect(a?.accept).toMatchObject({ kind: "message" });
    expect(a?.accept.kind === "message" && a.accept.draft).toContain(`${TAG} Stars`);
    expect(a?.accept.kind === "message" && a.accept.draft).toMatch(/^Hi Peter,/);
  });

  it("an account with a renewal due puts the renewal first", async () => {
    expect(await getNextAction(manager, "account", accountId, NOW)).toMatchObject({
      rule: "renewal",
      reason: "The contract ends in 40 days.",
      accept: { kind: "task", title: "Renewal: talk to Mwansa Holdings" },
    });
  });

  it("dismissing is remembered for that person, and the next suggestion shows", async () => {
    await dismissNextAction(manager, { type: "account", id: accountId, rule: "renewal" }, NOW);
    expect((await getNextAction(manager, "account", accountId, NOW))?.rule).toBe("noReply");
    const row = await org.db.dismissal.findFirstOrThrow({ where: { userId: manager.id } });
    expect(row.itemKey).toBe(`account:${accountId}:renewal`);
    const audit = await org.db.auditLog.count({ where: { entity: "Dismissal" } });
    expect(audit).toBe(1);
  });

  it("a deal stuck in its stage: accepting files the task, and the suggestion stands down", async () => {
    const a = await getNextAction(manager, "opportunity", dealId, NOW);
    expect(a).toMatchObject({ rule: "aging", reason: expect.stringMatching(/for 30 days\.$/) });
    await acceptNextAction(manager, { type: "opportunity", id: dealId, rule: "aging" }, NOW);
    const task = await org.db.task.findFirstOrThrow({ where: { opportunityId: dealId } });
    expect(task.title).toBe("Agree the next step with Mwansa Holdings");
    expect((await getNextAction(manager, "opportunity", dealId, NOW))?.rule).not.toBe("aging");
  });

  it("refuses to accept a suggestion that is not the current one", async () => {
    await expect(
      acceptNextAction(manager, { type: "lead", id: leadId, rule: "renewal" }, NOW),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("a rep sees nothing for records they may not see", async () => {
    expect(await getNextAction(rep, "lead", leadId, NOW)).toBeNull();
    expect(await getNextAction(rep, "opportunity", dealId, NOW)).toBeNull();
  });

  it("never reads or dismisses another organisation's records", async () => {
    expect(await getNextAction(otherManager, "lead", leadId, NOW)).toBeNull();
    expect(await getNextAction(otherManager, "account", accountId, NOW)).toBeNull();
    await expect(
      dismissNextAction(otherManager, { type: "lead", id: leadId, rule: "noReply" }, NOW),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await other.db.dismissal.count()).toBe(0);
  });
});
