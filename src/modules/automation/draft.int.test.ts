import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import type { AppError } from "@/lib/errors";
import type { Transport } from "@/lib/narrative-client";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { createRule, draftRuleFromWords } from "./mutations";
import { listRules } from "./queries";

// E21-07: automations from plain words, with a fake Brutus. Three example sentences, a refusal,
// a draft that names what the organisation does not have, and Brutus being down.
const TAG = `ad${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const env = { url: "https://brutus.test", apiKey: "test-key" };
let org: TestOrg;
let manager: SessionUser;
let rep: SessionUser;
let templateId = "";
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;

/** A fake Brutus that answers with this rule (or this JSON). */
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

beforeAll(async () => {
  org = await createTestOrg(TAG);
  await org.db.organisation.update({ where: { id: org.id }, data: { plan: "GROWTH" } });
  manager = await org.user("mgr", "MANAGER", `${TAG}-a`);
  rep = await org.user("rep", "REP", `${TAG}-a`);
  templateId = (
    await org.db.messageTemplate.create({
      data: { name: "Welcome SMS", channel: "SMS", body: "Hi" },
    })
  ).id;
}, 60_000);

afterAll(async () => {
  await org.remove();
}, 60_000);

describe("automations from plain words (E21-07)", () => {
  it("1: 'When someone new enquires, text them the welcome and have their owner call tomorrow'", async () => {
    const out = await draftRuleFromWords(
      manager,
      {
        sentence:
          "When someone new enquires, text them the welcome and have their owner call tomorrow",
      },
      deps({
        rule: {
          name: "Welcome new enquiries",
          trigger: "LEAD_CREATED",
          actions: [
            { type: "SEND_TEMPLATE", templateId },
            { type: "CREATE_TASK", title: "Call them", dueInDays: 1 },
          ],
        },
      }),
    );
    expect(out.kind).toBe("rule");
    if (out.kind !== "rule") return;
    expect(out.steps).toEqual([
      "When a lead is created",
      "Then send the SMS template Welcome SMS",
      'Then create a task for the owner: "Call them", due in 1 day',
    ]);
    // Nothing is saved until the admin saves the reviewed rule, which starts switched off.
    expect(await listRules(manager)).toEqual([]);
    const saved = await createRule(manager, {
      ...out.rule,
      conditions: {},
      days: "",
    });
    expect(saved.enabled).toBe(false);
  });

  it("2: 'If a big deal goes quiet for two weeks, tell the manager' keeps the amount and days", async () => {
    const out = await draftRuleFromWords(
      manager,
      { sentence: "If a deal over K50,000 goes quiet for two weeks, tell the manager" },
      deps({
        rule: {
          name: "Big quiet deals",
          trigger: "DEAL_IDLE",
          days: 14,
          conditions: { minAmount: 50000 },
          actions: [{ type: "NOTIFY", who: "MANAGER", message: "A big deal has gone quiet" }],
        },
      }),
    );
    expect(out.kind === "rule" && out.rule.conditions).toEqual({ days: 14, minAmount: 5_000_000 });
    expect(out.kind === "rule" && out.steps[0]).toBe("When a deal has had no activity for 14 days");
  });

  it("3: 'Email the family a birthday card' is said to be impossible, not invented", async () => {
    const out = await draftRuleFromWords(
      manager,
      { sentence: "On each member's birthday, email their family a card" },
      deps({ rule: null, cannot: "Rules cannot run on birthdays or send email yet." }),
    );
    expect(out).toEqual({
      kind: "cannot",
      reason: "Rules cannot run on birthdays or send email yet.",
    });
  });

  it("refuses a draft that names an owner or stage the organisation does not have", async () => {
    const out = await draftRuleFromWords(
      manager,
      { sentence: "When a lead arrives, give it to Sam" },
      deps({
        rule: {
          name: "Give to Sam",
          trigger: "LEAD_CREATED",
          actions: [{ type: "ASSIGN_OWNER", userId: "sam-who-does-not-exist" }],
        },
      }),
    );
    expect(out).toEqual({ kind: "unavailable" });
  });

  it("says Brutus is unavailable when it is down, and never throws", async () => {
    const down: Transport = async () => {
      throw new Error("down");
    };
    expect(
      await draftRuleFromWords(
        manager,
        { sentence: "When a lead arrives, call them today" },
        { env, transport: down, warn: () => {} },
      ),
    ).toEqual({ kind: "unavailable" });
  });

  it("is for managers and admins, and needs a sentence", async () => {
    expect(
      (await caught(draftRuleFromWords(rep, { sentence: "When a lead arrives, call" }))).code,
    ).toBe("FORBIDDEN");
    expect((await caught(draftRuleFromWords(manager, { sentence: "call" }))).code).toBe(
      "VALIDATION",
    );
  });
});
