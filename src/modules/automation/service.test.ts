import { describe, expect, it } from "vitest";

import { PACKS } from "@/modules/industry/packs";
import { DEFAULT_VOCABULARY, resolveVocabulary } from "@/modules/industry/service";
import type { FeatureKey } from "@/modules/industry/types";

import {
  MAX_ACTIONS_PER_EVENT,
  MAX_CHAIN,
  STARTER_RULES,
  TRIGGERS,
  actionFits,
  daysBetween,
  planRun,
  rulePresets,
  ruleMatches,
  ruleSummary,
  ruleWords,
  timedRunDue,
  triggerOf,
  triggerText,
  type Action,
  type AutomationEvent,
  type Conditions,
  type TriggerKey,
} from "./service";
import { ruleInputSchema } from "./types";

// E14-05: the matcher, per trigger and per condition, the loop guard and the action cap.
const lead = { kind: "lead" as const, id: "l1", ownerId: "u1", label: "Kafue Foods", phone: null };
const deal = {
  kind: "opportunity" as const,
  id: "o1",
  ownerId: "u1",
  label: "Fibre",
  accountId: "a1",
};

function event(trigger: TriggerKey, facts: AutomationEvent["facts"] = {}, causedBy?: string[]) {
  const target = ["LEAD_CREATED", "LEAD_STATUS_CHANGED", "MESSAGE_RECEIVED"].includes(trigger)
    ? lead
    : deal;
  return { trigger, entity: "Lead" as const, entityId: "x", facts, target, causedBy };
}
const rule = (trigger: TriggerKey, conditions: Conditions = {}, id = "r1", enabled = true) => ({
  id,
  trigger,
  conditions,
  enabled,
});
const task: Action = { type: "CREATE_TASK", title: "Call", dueInDays: 1 };

describe("the trigger table", () => {
  it("holds the eight triggers the ticket names", () => {
    expect(TRIGGERS.map((t) => t.key)).toEqual([
      "LEAD_CREATED",
      "LEAD_STATUS_CHANGED",
      "DEAL_STAGE_CHANGED",
      "DEAL_IDLE",
      "TASK_OVERDUE",
      "MESSAGE_RECEIVED",
      "CONTRACT_SIGNED",
      "RENEWAL_DUE",
    ]);
  });
});

describe("ruleMatches, per trigger", () => {
  it.each([
    "LEAD_CREATED",
    "LEAD_STATUS_CHANGED",
    "DEAL_STAGE_CHANGED",
    "TASK_OVERDUE",
    "MESSAGE_RECEIVED",
    "CONTRACT_SIGNED",
  ] as const)("%s matches its own event only", (trigger) => {
    expect(ruleMatches(rule(trigger), event(trigger))).toBe(true);
    const other = trigger === "LEAD_CREATED" ? "CONTRACT_SIGNED" : "LEAD_CREATED";
    expect(ruleMatches(rule(trigger), event(other))).toBe(false);
  });

  it("DEAL_IDLE matches once the deal has been quiet for N days or more", () => {
    const r = rule("DEAL_IDLE", { days: 14 });
    expect(ruleMatches(r, event("DEAL_IDLE", { days: 13 }))).toBe(false);
    expect(ruleMatches(r, event("DEAL_IDLE", { days: 14 }))).toBe(true);
    expect(ruleMatches(r, event("DEAL_IDLE", { days: 40 }))).toBe(true);
    expect(ruleMatches(rule("DEAL_IDLE"), event("DEAL_IDLE", { days: 40 }))).toBe(false);
  });

  it("RENEWAL_DUE matches inside N days and not after the date has passed", () => {
    const r = rule("RENEWAL_DUE", { days: 60 });
    expect(ruleMatches(r, event("RENEWAL_DUE", { days: 61 }))).toBe(false);
    expect(ruleMatches(r, event("RENEWAL_DUE", { days: 60 }))).toBe(true);
    expect(ruleMatches(r, event("RENEWAL_DUE", { days: 0 }))).toBe(true);
    expect(ruleMatches(r, event("RENEWAL_DUE", { days: -1 }))).toBe(false);
    expect(ruleMatches(r, event("RENEWAL_DUE", {}))).toBe(false);
  });

  it("never matches a switched-off rule", () => {
    expect(ruleMatches(rule("LEAD_CREATED", {}, "r1", false), event("LEAD_CREATED"))).toBe(false);
  });
});

describe("ruleMatches, per condition", () => {
  const on = (conditions: Conditions, facts: AutomationEvent["facts"]) =>
    ruleMatches(rule("DEAL_STAGE_CHANGED", conditions), event("DEAL_STAGE_CHANGED", facts));

  it("grade", () => {
    expect(on({ grades: ["GOLD"] }, { grade: "GOLD" })).toBe(true);
    expect(on({ grades: ["GOLD"] }, { grade: "SILVER" })).toBe(false);
    expect(on({ grades: ["GOLD"] }, {})).toBe(false);
  });
  it("stage", () => {
    expect(on({ stages: ["NEGOTIATE", "PROPOSE"] }, { stage: "PROPOSE" })).toBe(true);
    expect(on({ stages: ["NEGOTIATE"] }, { stage: "QUALIFY" })).toBe(false);
  });
  it("sector", () => {
    expect(on({ sectors: ["RETAIL"] }, { sector: "RETAIL" })).toBe(true);
    expect(on({ sectors: ["RETAIL"] }, { sector: null })).toBe(false);
  });
  it("amount at least", () => {
    expect(on({ minAmount: 100 }, { amount: 100 })).toBe(true);
    expect(on({ minAmount: 100 }, { amount: 99 })).toBe(false);
    expect(on({ minAmount: 100 }, {})).toBe(false);
    expect(on({ minAmount: 0 }, { amount: 0 })).toBe(true);
  });
  it("owner", () => {
    expect(on({ ownerIds: ["u1", "u2"] }, { ownerId: "u2" })).toBe(true);
    expect(on({ ownerIds: ["u1"] }, { ownerId: null })).toBe(false);
  });
  it("channel", () => {
    expect(on({ channels: ["WEB_FORM"] }, { channel: "WEB_FORM" })).toBe(true);
    expect(on({ channels: ["WEB_FORM"] }, { channel: "EMAIL" })).toBe(false);
  });
  it("lead status", () => {
    expect(on({ leadStatuses: ["QUALIFIED"] }, { leadStatus: "QUALIFIED" })).toBe(true);
    expect(on({ leadStatuses: ["QUALIFIED"] }, { leadStatus: "NEW" })).toBe(false);
  });
  it("needs every condition at once; no conditions matches everything", () => {
    expect(on({ grades: ["GOLD"], sectors: ["RETAIL"] }, { grade: "GOLD", sector: "MINING" })).toBe(
      false,
    );
    expect(on({ grades: [], sectors: [] }, {})).toBe(true);
  });
});

describe("planRun", () => {
  const withActions = (id: string, n: number, trigger: TriggerKey = "LEAD_CREATED") => ({
    ...rule(trigger, {}, id),
    actions: Array.from({ length: n }, () => task),
  });

  it("runs every matching rule with its actions, in order", () => {
    const plans = planRun([withActions("a", 2), withActions("b", 1)], event("LEAD_CREATED"));
    expect(plans.map((p) => [p.rule.id, p.status])).toEqual([
      ["a", "RUN"],
      ["b", "RUN"],
    ]);
  });

  it("skips a rule on a change its own actions made (it cannot trigger itself)", () => {
    const plans = planRun(
      [withActions("a", 1, "LEAD_STATUS_CHANGED"), withActions("b", 1, "LEAD_STATUS_CHANGED")],
      event("LEAD_STATUS_CHANGED", {}, ["a"]),
    );
    expect(plans[0]).toMatchObject({
      status: "SKIPPED",
      reason: "Skipped: this rule caused the change.",
    });
    expect(plans[1]).toMatchObject({ status: "RUN" });
  });

  it("stops a chain of rule-made changes after MAX_CHAIN steps", () => {
    const chain = Array.from({ length: MAX_CHAIN }, (_, i) => `c${i}`);
    const [plan] = planRun(
      [withActions("z", 1, "LEAD_STATUS_CHANGED")],
      event("LEAD_STATUS_CHANGED", {}, chain),
    );
    expect(plan).toMatchObject({ status: "SKIPPED" });
  });

  it("runs at most 10 actions for one event and skips the rest", () => {
    const plans = planRun(
      [withActions("a", 4), withActions("b", 4), withActions("c", 4), withActions("d", 1)],
      event("LEAD_CREATED"),
    );
    const ran = plans.flatMap((p) => (p.status === "RUN" ? p.actions : []));
    expect(ran).toHaveLength(MAX_ACTIONS_PER_EVENT);
    expect(plans[2]).toMatchObject({ status: "RUN", dropped: 2 });
    expect(plans[3]).toMatchObject({ status: "SKIPPED" });
  });

  it("leaves out rules that do not match", () => {
    expect(planRun([withActions("a", 1, "CONTRACT_SIGNED")], event("LEAD_CREATED"))).toEqual([]);
  });
});

describe("timed triggers run once per record per stretch", () => {
  const d = (s: string) => new Date(s);
  it("runs a first time", () => {
    expect(timedRunDue("DEAL_IDLE", null, d("2030-01-01"))).toBe(true);
    expect(timedRunDue("TASK_OVERDUE", null, null)).toBe(true);
  });
  it("runs an idle deal again only after new activity", () => {
    expect(timedRunDue("DEAL_IDLE", d("2030-01-10"), d("2030-01-01"))).toBe(false);
    expect(timedRunDue("DEAL_IDLE", d("2030-01-10"), d("2030-01-12"))).toBe(true);
  });
  it("runs an overdue task or a renewal once", () => {
    expect(timedRunDue("TASK_OVERDUE", d("2030-01-10"), d("2030-02-01"))).toBe(false);
    expect(timedRunDue("RENEWAL_DUE", d("2030-01-10"), null)).toBe(false);
  });
  it("counts whole days", () => {
    expect(daysBetween(d("2030-01-01T00:00:00Z"), d("2030-01-15T23:00:00Z"))).toBe(14);
  });
});

describe("actionFits", () => {
  it("keeps lead-only actions to leads", () => {
    expect(actionFits({ type: "SET_LEAD_STATUS", status: "QUALIFIED" }, deal)).toMatch(/lead/);
    expect(actionFits({ type: "SEND_TEMPLATE", templateId: "t" }, deal)).toMatch(/lead/);
    expect(actionFits({ type: "SET_LEAD_STATUS", status: "QUALIFIED" }, lead)).toBeNull();
    expect(actionFits(task, deal)).toBeNull();
  });
});

describe("the rule form", () => {
  const ok = {
    name: "Hot deals",
    trigger: "DEAL_STAGE_CHANGED",
    conditions: { grades: ["GOLD", "GOLD"], stages: [], minAmount: "50000" },
    actions: [{ type: "CREATE_TASK", title: "Call", dueInDays: "2" }],
  };
  const errorsOf = (input: unknown) => {
    const r = ruleInputSchema.safeParse(input);
    return r.success
      ? {}
      : Object.fromEntries(r.error.issues.map((i) => [i.path.join("."), i.message]));
  };

  it("keeps only the set conditions, once each, with the amount in ngwee", () => {
    expect(ruleInputSchema.parse(ok)).toEqual({
      name: "Hot deals",
      trigger: "DEAL_STAGE_CHANGED",
      conditions: { grades: ["GOLD"], minAmount: 5_000_000 },
      actions: [{ type: "CREATE_TASK", title: "Call", dueInDays: 2 }],
    });
  });

  it("needs a name, a trigger and at least one action, and at most five", () => {
    expect(errorsOf({ ...ok, name: "" }).name).toBe("Give the rule a name.");
    expect(errorsOf({ ...ok, trigger: "WHENEVER" }).trigger).toBe("Pick when the rule runs.");
    expect(errorsOf({ ...ok, actions: [] }).actions).toBe("Add at least one action.");
    expect(errorsOf({ ...ok, actions: Array(6).fill(ok.actions[0]) }).actions).toBe(
      "A rule can have up to 5 actions.",
    );
  });

  it("needs days for the idle and renewal triggers, and keeps them only there", () => {
    expect(errorsOf({ ...ok, trigger: "DEAL_IDLE" }).days).toBe("Enter a number of days.");
    expect(ruleInputSchema.parse({ ...ok, trigger: "DEAL_IDLE", days: "14" }).conditions.days).toBe(
      14,
    );
    expect(ruleInputSchema.parse({ ...ok, days: "14" }).conditions.days).toBeUndefined();
  });

  it("checks each action's own fields", () => {
    expect(
      errorsOf({ ...ok, actions: [{ type: "CREATE_TASK", title: "", dueInDays: 1 }] })[
        "actions.0.title"
      ],
    ).toBe("Say what the task is.");
    expect(
      errorsOf({ ...ok, actions: [{ type: "NOTIFY", who: "OWNER", message: "" }] })[
        "actions.0.message"
      ],
    ).toBe("Write the message.");
    expect(errorsOf({ ...ok, actions: [{ type: "DANCE" }] })["actions.0.type"]).toBe(
      "Pick what to do.",
    );
  });

  it("refuses a lead-only action on a deal trigger", () => {
    expect(
      errorsOf({ ...ok, actions: [{ type: "SET_LEAD_STATUS", status: "QUALIFIED" }] })[
        "actions.0.type"
      ],
    ).toMatch(/needs a lead/);
    expect(
      ruleInputSchema.safeParse({
        ...ok,
        trigger: "LEAD_CREATED",
        actions: [{ type: "SET_LEAD_STATUS", status: "QUALIFIED" }],
      }).success,
    ).toBe(true);
  });

  it("accepts every starter rule", () => {
    expect(STARTER_RULES).toHaveLength(3);
    for (const s of STARTER_RULES) {
      const parsed = ruleInputSchema.safeParse({
        name: s.name,
        trigger: s.trigger,
        days: s.conditions.days,
        conditions: {},
        actions: s.actions,
      });
      expect(parsed.success, s.name).toBe(true);
    }
  });
});

describe("triggerOf", () => {
  it("finds every trigger by its key", () => {
    for (const t of TRIGGERS) expect(triggerOf(t.key)).toBe(t);
  });
});

describe("a trigger in words (page review)", () => {
  const b2b = ruleWords(DEFAULT_VOCABULARY);

  it("shows the rule's own number of days, never a literal N", () => {
    expect(triggerText("RENEWAL_DUE", b2b, 90)).toBe("A subscription renews within 90 days");
    expect(triggerText("DEAL_IDLE", b2b, 10)).toBe("A deal has had no activity for 10 days");
    expect(triggerText("DEAL_IDLE", b2b, 1)).toBe("A deal has had no activity for 1 day");
    // The picker, before a number is typed, keeps the placeholder.
    expect(triggerText("DEAL_IDLE", b2b)).toBe("A deal has had no activity for N days");
    expect(triggerText("TASK_OVERDUE", b2b, 5)).toBe("A task is overdue");
  });

  it("uses the organisation's words for leads, deals and contracts", () => {
    // B2B keeps the words the app always had.
    expect(b2b).toEqual({ lead: "lead", deal: "deal", contract: "contract" });
    const church = ruleWords(resolveVocabulary("church"));
    expect(church).toEqual({ lead: "visitor", deal: "journey", contract: "agreement" });
    expect(triggerText("DEAL_IDLE", church, 21)).toBe("A journey has had no activity for 21 days");
    expect(triggerText("MESSAGE_RECEIVED", church)).toBe("A message comes in from a visitor");
    const school = ruleWords(resolveVocabulary("school"));
    expect(triggerText("LEAD_CREATED", school)).toBe("An enquiry is created");
    expect(triggerText("LEAD_STATUS_CHANGED", school)).toBe("An enquiry's status changes");
    expect(triggerText("CONTRACT_SIGNED", school)).toBe("An enrolment agreement is signed");
  });

  it("reads a rule as one line: when, then what it does", () => {
    expect(
      ruleSummary(
        {
          trigger: "LEAD_CREATED",
          conditions: {},
          actions: [{ type: "CREATE_TASK", title: "Call the new lead", dueInDays: 1 }],
        },
        b2b,
      ),
    ).toBe('When a lead is created, create the task "Call the new lead".');
    expect(
      ruleSummary(
        {
          trigger: "DEAL_IDLE",
          conditions: { days: 21 },
          actions: [
            { type: "NOTIFY", who: "OWNER", message: "x" },
            { type: "NOTIFY", who: "MANAGER", message: "y" },
          ],
        },
        ruleWords(resolveVocabulary("church")),
      ),
    ).toBe(
      "When a journey has had no activity for 21 days, tell the owner and tell their manager.",
    );
  });
});

describe("ready-made rules per pack (page review)", () => {
  const org = (pack: string, disabledFeatures: FeatureKey[] = []) => ({
    pack,
    vocabulary: resolveVocabulary(pack),
    disabledFeatures,
  });

  it("starts with the pack's own rules, then the general ones it lacks", () => {
    expect(rulePresets(org("b2b")).map((p) => [p.name, p.trigger])).toEqual([
      ["Renewal in 90 days: open the conversation", "RENEWAL_DUE"],
      ["Deal quiet for 10 days: tell the owner", "DEAL_IDLE"],
      ["New lead: call within a day", "LEAD_CREATED"],
      ["A message came in: tell the owner", "MESSAGE_RECEIVED"],
      ["Task overdue: tell the manager", "TASK_OVERDUE"],
      ["Contract signed: plan the welcome call", "CONTRACT_SIGNED"],
    ]);
  });

  it("writes the general ones in the organisation's words", () => {
    const church = rulePresets(org("church", ["contracts"]));
    expect(church.map((p) => p.name)).toEqual([
      "New visitor: welcome within two days",
      "Journey quiet for 21 days: tell the owner",
      "A message came in: tell the owner",
      "Task overdue: tell the manager",
    ]);
    expect(church[2]!.actions).toEqual([
      { type: "NOTIFY", who: "OWNER", message: "A visitor has replied. Answer today." },
    ]);
    const school = rulePresets(org("school"));
    expect(school.find((p) => p.trigger === "MESSAGE_RECEIVED")!.actions[0]).toMatchObject({
      message: "An enquiry has replied. Answer today.",
    });
    expect(school.find((p) => p.trigger === "CONTRACT_SIGNED")!.name).toBe(
      "Enrolment agreement signed: plan the welcome call",
    );
  });

  it("leaves out contract and renewal rules when Contracts is switched off", () => {
    const ngo = rulePresets(org("ngo", ["contracts"]));
    expect(ngo.some((p) => p.trigger === "CONTRACT_SIGNED" || p.trigger === "RENEWAL_DUE")).toBe(
      false,
    );
    expect(rulePresets(org("ngo")).find((p) => p.trigger === "CONTRACT_SIGNED")!.name).toBe(
      "Agreement signed: plan the first report",
    );
  });

  it("gives every pack's presets a unique key and a rule the form accepts", () => {
    for (const pack of PACKS) {
      const presets = rulePresets(org(pack.key, [...pack.disabledFeatures]));
      expect(presets.length, pack.key).toBeGreaterThanOrEqual(3);
      expect(new Set(presets.map((p) => p.key)).size, pack.key).toBe(presets.length);
      for (const p of presets) {
        expect(p.key, p.name).toMatch(/^[a-z0-9-]+$/);
        const parsed = ruleInputSchema.safeParse({
          name: p.name,
          trigger: p.trigger,
          days: p.conditions.days,
          conditions: {},
          actions: p.actions,
        });
        expect(parsed.success, `${pack.key}: ${p.name}`).toBe(true);
      }
    }
  });
});
