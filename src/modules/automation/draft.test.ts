import { describe, expect, it } from "vitest";

import { buildRulePrompt, describeRule, parseRuleDraft, type DraftContext } from "./draft";

// E21-07: automations from plain words. Brutus drafts a rule in the existing schema; nothing it
// invents passes, and what cannot be done is said so.

const ctx: DraftContext = {
  currency: "ZMW",
  stages: [
    { key: "QUALIFY", name: "Trial booked" },
    { key: "PROPOSE", name: "Trial done" },
  ],
  sectors: [{ key: "UNDER_10S", name: "Under 10s" }],
  owners: [{ id: "u1", name: "Joseph Phiri" }],
  templates: [{ id: "t1", name: "Welcome SMS" }],
};

const reply = (rule: unknown, cannot?: string) =>
  JSON.stringify(cannot ? { rule: null, cannot } : { rule });

describe("parseRuleDraft", () => {
  it("accepts a lead rule with a task, keeping only what is set", () => {
    const out = parseRuleDraft(
      reply({
        name: "Call new trialists",
        trigger: "LEAD_CREATED",
        conditions: { channels: ["WEB_FORM"] },
        actions: [{ type: "CREATE_TASK", title: "Call them", dueInDays: 1 }],
      }),
      ctx,
    );
    expect(out).toEqual({
      ok: true,
      rule: {
        name: "Call new trialists",
        trigger: "LEAD_CREATED",
        conditions: { channels: ["WEB_FORM"] },
        actions: [{ type: "CREATE_TASK", title: "Call them", dueInDays: 1 }],
      },
    });
  });

  it("turns a typed amount into minor units and keeps the days", () => {
    const out = parseRuleDraft(
      reply({
        name: "Nudge quiet big deals",
        trigger: "DEAL_IDLE",
        days: 14,
        conditions: { minAmount: 50000, stages: ["PROPOSE"] },
        actions: [{ type: "NOTIFY", who: "MANAGER", message: "A big deal has gone quiet" }],
      }),
      ctx,
    );
    expect("rule" in out && out.rule.conditions).toEqual({
      days: 14,
      minAmount: 5_000_000,
      stages: ["PROPOSE"],
    });
  });

  it("refuses names that are not in the organisation's lists", () => {
    expect(
      parseRuleDraft(
        reply({
          name: "x",
          trigger: "DEAL_STAGE_CHANGED",
          conditions: { stages: ["NEGOTIATE"] },
          actions: [{ type: "CREATE_TASK", title: "x", dueInDays: 1 }],
        }),
        ctx,
      ),
    ).toMatchObject({ ok: false });
    expect(
      parseRuleDraft(
        reply({
          name: "x",
          trigger: "LEAD_CREATED",
          actions: [{ type: "ASSIGN_OWNER", userId: "ghost" }],
        }),
        ctx,
      ),
    ).toMatchObject({ ok: false });
    expect(
      parseRuleDraft(
        reply({
          name: "x",
          trigger: "LEAD_CREATED",
          actions: [{ type: "SEND_TEMPLATE", templateId: "nope" }],
        }),
        ctx,
      ),
    ).toMatchObject({ ok: false });
  });

  it("refuses an unknown trigger, a missing action and text that is not JSON", () => {
    expect(
      parseRuleDraft(reply({ name: "x", trigger: "EVERY_FULL_MOON", actions: [] }), ctx).ok,
    ).toBe(false);
    expect(parseRuleDraft(reply({ name: "x", trigger: "LEAD_CREATED", actions: [] }), ctx).ok).toBe(
      false,
    );
    expect(parseRuleDraft("Sure! Here is your rule.", ctx).ok).toBe(false);
  });

  it("passes on what cannot be done, in Brutus's words", () => {
    expect(parseRuleDraft(reply(null, "Rules cannot send email yet."), ctx)).toEqual({
      ok: true,
      cannot: "Rules cannot send email yet.",
    });
  });
});

describe("describeRule", () => {
  it("reads the rule back as steps in the organisation's names", () => {
    expect(
      describeRule(
        {
          name: "x",
          trigger: "DEAL_IDLE",
          conditions: { days: 14, stages: ["PROPOSE"], minAmount: 5_000_000, ownerIds: ["u1"] },
          actions: [
            { type: "CREATE_TASK", title: "Call them", dueInDays: 1 },
            { type: "SEND_TEMPLATE", templateId: "t1" },
          ],
        },
        ctx,
        (n) => `K${n / 100}`,
      ),
    ).toEqual([
      "When a deal has had no activity for 14 days",
      "Only if the deal stage is Trial done",
      "Only if the deal is at least K50000",
      "Only if the owner is Joseph Phiri",
      'Then create a task for the owner: "Call them", due in 1 day',
      "Then send the SMS template Welcome SMS",
    ]);
  });
});

describe("buildRulePrompt", () => {
  it("names the sentence, the schema and the organisation's own lists", () => {
    const p = buildRulePrompt("When a trialist signs up, call them tomorrow", ctx);
    expect(p).toContain("When a trialist signs up, call them tomorrow");
    expect(p).toContain("LEAD_CREATED");
    expect(p).toContain("PROPOSE (Trial done)");
    expect(p).toContain("u1 (Joseph Phiri)");
    expect(p).toContain("t1 (Welcome SMS)");
    expect(p).toContain('"cannot"');
  });
});

describe("deals that count (E21-02)", () => {
  it("keeps a count as typed instead of turning it into minor units", () => {
    const out = parseRuleDraft(
      JSON.stringify({
        rule: {
          name: "Big intakes",
          trigger: "DEAL_STAGE_CHANGED",
          conditions: { minAmount: 20 },
          actions: [{ type: "NOTIFY", who: "OWNER", message: "A big intake moved" }],
        },
      }),
      { ...ctx, counts: true },
    );
    expect("rule" in out && out.rule.conditions).toEqual({ minAmount: 20 });
  });
});
