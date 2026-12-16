import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import type { AppError } from "@/lib/errors";
import type { HttpClient, HttpRequest } from "@/modules/integrations/types";
import type { RegistryConfig } from "@/modules/integrations/registry";
import { changeOpportunityStage, createLead, updateLead } from "@/modules/pipeline/mutations";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { saveIndustrySettings } from "@/modules/industry/mutations";

import { dispatchAutomation, runTimedAutomations } from "./engine";
import {
  addAllPresetRules,
  addPresetRule,
  addStarterRules,
  createRule,
  deleteRule,
  setRuleEnabled,
  updateRule,
} from "./mutations";
import { getRuleOptions, getRulePresets, listRuleRuns, listRules } from "./queries";

// E14-05 against a real database: building rules, each trigger firing from the real change,
// the timed triggers, the loop guard, the action cap and failures that never block the change.
const TAG = `au${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const NOW = new Date("2030-06-01T08:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
let org: TestOrg;
let admin: SessionUser;
let manager: SessionUser;
let rep: SessionUser;
let readonly: SessionUser;
let accountId: string;

const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;
const runs = (ruleId: string) =>
  org.db.automationRun.findMany({ where: { ruleId }, orderBy: { at: "asc" } });
const config: RegistryConfig = {
  mode: "mock",
  integrationsUrl: "http://mock.test",
  balloads: { appEnv: "local" },
};
function fakeSms() {
  const calls: HttpRequest[] = [];
  const http: HttpClient = async (req) => {
    calls.push(req);
    return { status: 200, body: { id: `SMS-${TAG}-${calls.length}`, status: "QUEUED" } };
  };
  return { http, calls };
}

let n = 0;
async function rule(input: Record<string, unknown>, on = true) {
  n += 1;
  const saved = await createRule(manager, { name: `${TAG} rule ${n}`, ...input });
  if (on) await setRuleEnabled(manager, saved.id, true);
  return saved;
}
const leadInput = (company: string) => ({
  company: `${TAG} ${company}`,
  contactName: "Ruth Phiri",
});

beforeAll(async () => {
  org = await createTestOrg(TAG);
  admin = await org.user("adm", "ADMIN");
  manager = await org.user("mgr", "MANAGER", `${TAG}-a`);
  rep = await org.user("rep", "REP", `${TAG}-a`);
  readonly = await org.user("ro", "READONLY");
  accountId = (
    await org.db.account.create({
      data: { name: `${TAG} Kafue Foods`, sector: "RETAIL", ownerId: rep.id },
    })
  ).id;
});

afterAll(() => org.remove());

describe("managing rules", () => {
  it("lets a manager build a rule, starting switched off, audited", async () => {
    const r = await createRule(manager, {
      name: `${TAG} Big deals`,
      trigger: "DEAL_STAGE_CHANGED",
      conditions: { stages: ["NEGOTIATE"], minAmount: "50000" },
      actions: [{ type: "NOTIFY", who: "MANAGER", message: "A big deal moved." }],
    });
    expect(r).toMatchObject({ enabled: false, trigger: "DEAL_STAGE_CHANGED" });
    expect(r.conditions).toEqual({ stages: ["NEGOTIATE"], minAmount: 5_000_000 });
    const audit = await org.db.auditLog.findMany({ where: { entityId: r.id } });
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      entity: "AutomationRule",
      action: "CREATE",
      actorId: manager.id,
    });
    expect((await listRules(admin)).map((x) => x.id)).toContain(r.id);
  });

  it("edits, switches and deletes a rule, each audited", async () => {
    const r = await rule(
      { trigger: "LEAD_CREATED", actions: [{ type: "CREATE_TASK", title: "Call", dueInDays: 1 }] },
      false,
    );
    await updateRule(admin, r.id, {
      name: `${TAG} renamed`,
      trigger: "LEAD_CREATED",
      actions: [{ type: "CREATE_TASK", title: "Call today", dueInDays: 0 }],
    });
    expect((await setRuleEnabled(manager, r.id, true)).enabled).toBe(true);
    await deleteRule(manager, r.id);
    expect(await org.db.automationRule.findUnique({ where: { id: r.id } })).toBeNull();
    const actions = (await org.db.auditLog.findMany({ where: { entityId: r.id } })).map(
      (a) => a.action,
    );
    expect(actions.sort()).toEqual(["CREATE", "DELETE", "UPDATE", "UPDATE"]);
  });

  it("refuses reps and read-only users", async () => {
    const input = {
      name: `${TAG} nope`,
      trigger: "LEAD_CREATED",
      actions: [{ type: "NOTIFY", who: "OWNER", message: "x" }],
    };
    for (const user of [rep, readonly]) {
      expect((await caught(createRule(user, input))).code).toBe("FORBIDDEN");
      expect((await caught(listRules(user))).code).toBe("FORBIDDEN");
    }
  });

  it("refuses an owner or template from outside the organisation and a name in use", async () => {
    const stranger = await createTestOrg(`${TAG}z`);
    try {
      const outsider = await stranger.user("x", "REP");
      const bad = await caught(
        createRule(manager, {
          name: `${TAG} assign`,
          trigger: "LEAD_CREATED",
          actions: [{ type: "ASSIGN_OWNER", userId: outsider.id }],
        }),
      );
      expect(bad.fields?.["actions.0.userId"]).toBe("Pick an owner from the list.");
      const noTemplate = await caught(
        createRule(manager, {
          name: `${TAG} send`,
          trigger: "LEAD_CREATED",
          actions: [{ type: "SEND_TEMPLATE", templateId: "nope" }],
        }),
      );
      expect(noTemplate.fields?.["actions.0.templateId"]).toBeTruthy();
    } finally {
      await stranger.remove();
    }
    const first = await rule(
      { trigger: "LEAD_CREATED", actions: [{ type: "NOTIFY", who: "OWNER", message: "x" }] },
      false,
    );
    const dup = await caught(
      createRule(manager, {
        name: first.name.toUpperCase(),
        trigger: "LEAD_CREATED",
        actions: [{ type: "NOTIFY", who: "OWNER", message: "x" }],
      }),
    );
    expect(dup.fields?.name).toBe("Another rule already has this name.");
    await deleteRule(manager, first.id);
  });

  it("offers the owners and SMS templates a rule can use", async () => {
    await org.db.messageTemplate.create({
      data: { name: `${TAG} sms`, channel: "SMS", body: "Hi" },
    });
    await org.db.messageTemplate.create({
      data: { name: `${TAG} mail`, channel: "EMAIL", subject: "s", body: "Hi" },
    });
    const options = await getRuleOptions(manager);
    expect(options.owners.map((o) => o.id)).toEqual(expect.arrayContaining([rep.id, manager.id]));
    expect(options.templates.map((t) => t.name)).toEqual([`${TAG} sms`]);
  });

  it("adds the three starter rules once, switched off", async () => {
    const fresh = await createTestOrg(`${TAG}s`);
    try {
      const boss = await fresh.user("boss", "ADMIN");
      expect(await addStarterRules(boss)).toBe(3);
      expect(await addStarterRules(boss)).toBe(0);
      const rows = await fresh.db.automationRule.findMany();
      expect(rows).toHaveLength(3);
      expect(rows.every((r) => !r.enabled)).toBe(true);
    } finally {
      await fresh.remove();
    }
  });
});

describe("ready-made rules (page review)", () => {
  it("offers the pack's rules in the organisation's words and adds one in a click", async () => {
    const fresh = await createTestOrg(`${TAG}p`);
    try {
      const boss = await fresh.user("boss", "ADMIN");
      await saveIndustrySettings(boss, { pack: "church", disabledFeatures: ["contracts"] });
      const presets = await getRulePresets(boss);
      expect(presets.map((p) => p.name)).toContain("Journey quiet for 21 days: tell the owner");
      expect(presets.find((p) => p.trigger === "MESSAGE_RECEIVED")?.actions).toEqual([
        { type: "NOTIFY", who: "OWNER", message: "A visitor has replied. Answer today." },
      ]);
      // Contracts is off, so no contract or renewal rule is offered.
      expect(presets.some((p) => ["CONTRACT_SIGNED", "RENEWAL_DUE"].includes(p.trigger))).toBe(
        false,
      );

      const quiet = presets.find((p) => p.trigger === "DEAL_IDLE")!;
      const added = await addPresetRule(boss, quiet.key);
      expect(added).toMatchObject({ name: quiet.name, trigger: "DEAL_IDLE", enabled: false });
      expect(added.conditions).toEqual({ days: 21 });
      const audit = await fresh.db.auditLog.findMany({ where: { entityId: added.id } });
      expect(audit.map((a) => [a.entity, a.action, a.actorId])).toEqual([
        ["AutomationRule", "CREATE", boss.id],
      ]);
      expect((await caught(addPresetRule(boss, quiet.key))).code).toBe("CONFLICT");
      expect((await caught(addPresetRule(boss, "not-a-ready-made-rule"))).code).toBe("NOT_FOUND");

      // Add all: the rest, once each, switched off.
      expect(await addAllPresetRules(boss)).toBe(presets.length - 1);
      expect(await addAllPresetRules(boss)).toBe(0);
      const rows = await fresh.db.automationRule.findMany();
      expect(rows).toHaveLength(presets.length);
      expect(rows.every((r) => !r.enabled)).toBe(true);
    } finally {
      await fresh.remove();
    }
  });

  it("are for managers and admins only", async () => {
    const key = (await getRulePresets(manager))[0]!.key;
    for (const user of [rep, readonly]) {
      expect((await caught(getRulePresets(user))).code).toBe("FORBIDDEN");
      expect((await caught(addPresetRule(user, key))).code).toBe("FORBIDDEN");
    }
  });
});

describe("rules fired by real changes", () => {
  it("a new lead gets a task for its owner, logged as a run with the lead", async () => {
    const r = await rule({
      trigger: "LEAD_CREATED",
      actions: [{ type: "CREATE_TASK", title: "Call the new lead", dueInDays: 1 }],
    });
    const lead = await createLead(rep, leadInput("Lumwana Stores"));
    const tasks = await org.db.task.findMany({ where: { leadId: lead.id } });
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({
      title: "Call the new lead",
      ownerId: rep.id,
      source: "AUTOMATION",
    });
    const log = await listRuleRuns(manager, r.id);
    expect(log[0]).toMatchObject({
      status: "OK",
      entity: "Lead",
      label: lead.company,
      href: `/leads?open=${lead.id}`,
    });
    await setRuleEnabled(manager, r.id, false);
  });

  it("a status change runs, and a rule whose condition does not fit does not", async () => {
    const qualified = await rule({
      trigger: "LEAD_STATUS_CHANGED",
      conditions: { leadStatuses: ["QUALIFIED"] },
      actions: [{ type: "NOTIFY", who: "OWNER", message: "Qualified: book the meeting." }],
    });
    const lead = await createLead(rep, leadInput("Status Co"));
    await updateLead(rep, lead.id, { ...leadInput("Status Co"), status: "CONTACTED" });
    expect(await runs(qualified.id)).toHaveLength(0);
    // The rep is the actor and the owner, yet a rule's notification is from nobody, so it lands.
    await updateLead(rep, lead.id, { ...leadInput("Status Co"), status: "QUALIFIED" });
    expect((await runs(qualified.id)).map((x) => x.status)).toEqual(["OK"]);
    const note = await org.db.notification.findFirst({
      where: { userId: rep.id, href: `/leads?open=${lead.id}` },
    });
    expect(note?.body).toBe("Qualified: book the meeting.");
    // Saving with the same status is not a change.
    await updateLead(rep, lead.id, { ...leadInput("Status Co"), status: "QUALIFIED", notes: "x" });
    expect(await runs(qualified.id)).toHaveLength(1);
    await setRuleEnabled(manager, qualified.id, false);
  });

  it("a deal moving stage tells the owner's manager, filtered by stage and amount", async () => {
    const r = await rule({
      trigger: "DEAL_STAGE_CHANGED",
      conditions: { stages: ["NEGOTIATE"], minAmount: "50000" },
      actions: [{ type: "NOTIFY", who: "MANAGER", message: "Big deal in negotiation." }],
    });
    const make = (amount: number) =>
      org.db.opportunity.create({
        data: {
          name: `${TAG} deal ${amount}`,
          accountId,
          ownerId: rep.id,
          amount,
          closeDate: new Date("2030-12-31"),
        },
      });
    const small = await make(1_000_000);
    const big = await make(9_000_000);
    await changeOpportunityStage(rep, small.id, { stage: "NEGOTIATE" });
    await changeOpportunityStage(rep, big.id, { stage: "PROPOSE" });
    expect(await runs(r.id)).toHaveLength(0);
    await changeOpportunityStage(rep, big.id, { stage: "NEGOTIATE" });
    expect((await runs(r.id)).map((x) => x.entityId)).toEqual([big.id]);
    const told = await org.db.notification.findMany({
      where: { href: `/pipeline?open=${big.id}`, body: "Big deal in negotiation." },
    });
    expect(told.map((x) => x.userId)).toEqual([manager.id]);
    await setRuleEnabled(manager, r.id, false);
  });
});

describe("the loop guard and the action cap", () => {
  it("a rule changing a lead's status does not set itself off again, and others still run once", async () => {
    const flip = await rule({
      trigger: "LEAD_STATUS_CHANGED",
      actions: [{ type: "SET_LEAD_STATUS", status: "QUALIFIED" }],
    });
    const watcher = await rule({
      trigger: "LEAD_STATUS_CHANGED",
      conditions: { leadStatuses: ["QUALIFIED"] },
      actions: [{ type: "NOTIFY", who: "OWNER", message: "Now qualified." }],
    });
    const lead = await createLead(rep, leadInput("Loop Co"));
    await updateLead(rep, lead.id, { ...leadInput("Loop Co"), status: "CONTACTED" });
    expect((await org.db.lead.findUniqueOrThrow({ where: { id: lead.id } })).status).toBe(
      "QUALIFIED",
    );
    const flipRuns = (await runs(flip.id)).filter((x) => x.entityId === lead.id);
    // The nested run is logged first: it finishes inside the outer one.
    expect(flipRuns.map((x) => x.status).sort()).toEqual(["OK", "SKIPPED"]);
    expect(flipRuns.find((x) => x.status === "SKIPPED")!.error).toBe(
      "Skipped: this rule caused the change.",
    );
    expect(
      (await runs(watcher.id)).filter((x) => x.entityId === lead.id).map((x) => x.status),
    ).toEqual(["OK"]);
    await setRuleEnabled(manager, flip.id, false);
    await setRuleEnabled(manager, watcher.id, false);
  });

  it("one event runs at most 10 actions", async () => {
    const task = { type: "CREATE_TASK", title: `${TAG} capped`, dueInDays: 1 };
    const a = await rule({ trigger: "LEAD_CREATED", actions: Array(5).fill(task) });
    const b = await rule({ trigger: "LEAD_CREATED", actions: Array(5).fill(task) });
    const c = await rule({ trigger: "LEAD_CREATED", actions: Array(5).fill(task) });
    const lead = await createLead(rep, leadInput("Cap Co"));
    expect(await org.db.task.count({ where: { leadId: lead.id, title: `${TAG} capped` } })).toBe(
      10,
    );
    expect((await runs(c.id)).at(-1)).toMatchObject({ status: "SKIPPED" });
    for (const r of [a, b, c]) await setRuleEnabled(manager, r.id, false);
  });
});

describe("a failed action", () => {
  it("is logged on the run and never blocks the change", async () => {
    const r = await rule({
      trigger: "LEAD_CREATED",
      actions: [
        { type: "CREATE_TASK", title: "Call", dueInDays: 1 },
        { type: "NOTIFY", who: "OWNER", message: "New lead" },
      ],
    });
    // A manager's lead goes to the pool: no owner, so neither action can run.
    const lead = await createLead(manager, leadInput("Pool Co"));
    expect(lead.ownerId).toBeNull();
    expect(await org.db.lead.findUnique({ where: { id: lead.id } })).not.toBeNull();
    const [run] = (await runs(r.id)).filter((x) => x.entityId === lead.id);
    expect(run).toMatchObject({ status: "FAILED" });
    expect(run!.error).toContain("The record has no owner to give the task to.");
    expect(run!.error).toContain("The record has no owner to tell.");
    await setRuleEnabled(manager, r.id, false);
  });

  it("does not send an SMS to a number on the do-not-contact list", async () => {
    const template = await org.db.messageTemplate.create({
      data: {
        name: `${TAG} hello`,
        channel: "SMS",
        body: "Hi {{contact_first_name}}, thanks for writing to us.",
      },
    });
    const r = await rule({
      trigger: "LEAD_CREATED",
      actions: [{ type: "SEND_TEMPLATE", templateId: template.id }],
    });
    const { http, calls } = fakeSms();
    const deps = { integrations: { config, http } };
    const ok = await org.db.lead.create({
      data: {
        company: `${TAG} Text Co`,
        contactName: "Ruth Phiri",
        ownerId: rep.id,
        phone: "+260971111111",
      },
    });
    const blocked = await org.db.lead.create({
      data: {
        company: `${TAG} Block Co`,
        contactName: "Ann",
        ownerId: rep.id,
        phone: "+260972222222",
      },
    });
    await org.db.doNotContact.create({ data: { kind: "PHONE", value: "+260972222222" } });
    const event = (l: { id: string; company: string; phone: string | null }) => ({
      trigger: "LEAD_CREATED" as const,
      entity: "Lead" as const,
      entityId: l.id,
      facts: {},
      target: {
        kind: "lead" as const,
        id: l.id,
        ownerId: rep.id,
        label: l.company,
        phone: l.phone,
      },
    });
    await dispatchAutomation(org.id, event(ok), deps);
    await dispatchAutomation(org.id, event(blocked), deps);
    expect(calls).toHaveLength(1);
    expect(JSON.stringify(calls[0]!.body)).toContain("Hi Ruth, thanks for writing to us.");
    const log = await runs(r.id);
    expect(log.find((x) => x.entityId === ok.id)?.status).toBe("OK");
    expect(log.find((x) => x.entityId === blocked.id)).toMatchObject({
      status: "FAILED",
      error: "Not sent: the number is on the do-not-contact list.",
    });
    await setRuleEnabled(manager, r.id, false);
  });
});

describe("timed triggers", () => {
  it("an idle deal runs once per quiet stretch, again after new activity", async () => {
    const r = await rule({
      trigger: "DEAL_IDLE",
      days: 14,
      actions: [{ type: "NOTIFY", who: "OWNER", message: "Quiet for two weeks." }],
    });
    const deal = await org.db.opportunity.create({
      data: {
        name: `${TAG} quiet`,
        accountId,
        ownerId: rep.id,
        amount: 100,
        closeDate: new Date("2030-12-31"),
        lastActivityAt: new Date(NOW.getTime() - 20 * DAY),
      },
    });
    const fresh = await org.db.opportunity.create({
      data: {
        name: `${TAG} busy`,
        accountId,
        ownerId: rep.id,
        amount: 100,
        closeDate: new Date("2030-12-31"),
        lastActivityAt: new Date(NOW.getTime() - 2 * DAY),
      },
    });
    await runTimedAutomations(org.id, { now: NOW });
    await runTimedAutomations(org.id, { now: new Date(NOW.getTime() + DAY) });
    // Deals from earlier tests are idle too by then; this one ran once over two ticks.
    expect((await runs(r.id)).filter((x) => x.entityId === deal.id)).toHaveLength(1);
    expect((await runs(r.id)).some((x) => x.entityId === fresh.id)).toBe(false);
    // New activity, then quiet again for 14 days: it counts anew.
    const later = new Date(NOW.getTime() + 2 * DAY);
    await org.db.opportunity.update({ where: { id: deal.id }, data: { lastActivityAt: later } });
    await org.db.automationRun.updateMany({
      where: { ruleId: r.id },
      data: { at: new Date(NOW.getTime() - DAY) },
    });
    await runTimedAutomations(org.id, { now: new Date(later.getTime() + 15 * DAY) });
    expect((await runs(r.id)).filter((x) => x.entityId === deal.id)).toHaveLength(2);
    await setRuleEnabled(manager, r.id, false);
  });

  it("an overdue task and a renewal inside N days each run once", async () => {
    const overdue = await rule({
      trigger: "TASK_OVERDUE",
      actions: [{ type: "NOTIFY", who: "MANAGER", message: "A task is overdue." }],
    });
    const renewal = await rule({
      trigger: "RENEWAL_DUE",
      days: 60,
      actions: [{ type: "CREATE_TASK", title: `${TAG} plan the renewal`, dueInDays: 7 }],
    });
    const task = await org.db.task.create({
      data: {
        title: `${TAG} late`,
        dueAt: new Date(NOW.getTime() - DAY),
        ownerId: rep.id,
        accountId,
      },
    });
    const product = await org.db.product.create({
      data: {
        code: `${TAG}P`.slice(0, 20),
        name: "Fibre",
        category: "Connectivity",
        listPrice: 100,
      },
    });
    const soon = await org.db.subscription.create({
      data: {
        accountId,
        productCode: product.code,
        annualValue: 100,
        startDate: new Date("2029-08-01"),
        endDate: new Date(NOW.getTime() + 30 * DAY),
      },
    });
    const far = await org.db.subscription.create({
      data: {
        accountId,
        productCode: product.code,
        annualValue: 100,
        startDate: new Date("2029-08-01"),
        endDate: new Date(NOW.getTime() + 200 * DAY),
      },
    });
    await runTimedAutomations(org.id, { now: NOW });
    await runTimedAutomations(org.id, { now: new Date(NOW.getTime() + 60_000) });
    // Earlier tests left tasks overdue by then too; each task runs once over two ticks.
    expect((await runs(overdue.id)).filter((x) => x.entityId === task.id)).toHaveLength(1);
    const ids = (await runs(overdue.id)).map((x) => x.entityId);
    expect(new Set(ids).size).toBe(ids.length);
    expect((await runs(renewal.id)).map((x) => x.entityId)).toEqual([soon.id]);
    expect((await runs(renewal.id)).some((x) => x.entityId === far.id)).toBe(false);
    expect(
      await org.db.task.count({ where: { accountId, title: `${TAG} plan the renewal` } }),
    ).toBe(1);
    const log = await listRuleRuns(manager, renewal.id);
    expect(log[0]!.label).toBe(`${TAG} Kafue Foods (${product.code})`);
  });
});
