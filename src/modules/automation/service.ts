// automation module - "when this happens, do that" (E14-05). Pure rules: the trigger,
// condition and action tables, whether a rule matches an event, the loop guard and the
// per-event action cap, and when a timed rule has already run for a record.
// No database and no clock in here.

import { Grade, LeadChannel, LeadStatus } from "@prisma/client";

import { kitFor } from "@/modules/industry/kits";
import { B2B_NOUNS } from "@/modules/industry/packs";
import { withArticle, word } from "@/modules/industry/service";
import type { FeatureKey, Vocabulary } from "@/modules/industry/types";
import { DEFAULT_STAGES, type StageKey } from "@/modules/pipeline/types";
import { DEFAULT_SECTOR_KEYS, type SectorKey } from "@/modules/sectors/types";

export type EntityKind = "Lead" | "Opportunity" | "Task" | "Contract" | "Subscription";

export const TRIGGERS = [
  { key: "LEAD_CREATED", label: "A lead is created", entity: "Lead", timed: false },
  { key: "LEAD_STATUS_CHANGED", label: "A lead's status changes", entity: "Lead", timed: false },
  {
    key: "DEAL_STAGE_CHANGED",
    label: "A deal moves stage",
    entity: "Opportunity",
    timed: false,
  },
  {
    key: "DEAL_IDLE",
    label: "A deal has had no activity for N days",
    entity: "Opportunity",
    timed: true,
  },
  { key: "TASK_OVERDUE", label: "A task is overdue", entity: "Task", timed: true },
  {
    key: "MESSAGE_RECEIVED",
    label: "A message comes in from a lead",
    entity: "Lead",
    timed: false,
  },
  { key: "CONTRACT_SIGNED", label: "A contract is signed", entity: "Contract", timed: false },
  {
    key: "RENEWAL_DUE",
    label: "A subscription renews within N days",
    entity: "Subscription",
    timed: true,
  },
] as const satisfies readonly { key: string; label: string; entity: EntityKind; timed: boolean }[];

export type TriggerKey = (typeof TRIGGERS)[number]["key"];
export const TRIGGER_KEYS = TRIGGERS.map((t) => t.key) as [TriggerKey, ...TriggerKey[]];
/** Triggers that need a number of days. */
export const TRIGGERS_WITH_DAYS: readonly TriggerKey[] = ["DEAL_IDLE", "RENEWAL_DUE"];

export function triggerOf(key: TriggerKey) {
  return TRIGGERS.find((t) => t.key === key)!;
}

/**
 * What a rule can filter on. Each names the triggers it applies to; a condition on a fact the
 * event does not have never matches, so a rule is never run on a guess.
 */
export const CONDITIONS = [
  { key: "grades", label: "Grade", kind: "multi", options: Object.values(Grade) },
  // The standard keys; the rule form offers the organisation's own stages instead (E12-17).
  {
    key: "stages",
    label: "Deal stage",
    kind: "multi",
    options: DEFAULT_STAGES.map((s) => s.stage),
  },
  { key: "sectors", label: "Sector", kind: "multi", options: [...DEFAULT_SECTOR_KEYS] },
  { key: "minAmount", label: "Deal amount at least", kind: "amount", options: [] },
  { key: "ownerIds", label: "Owner", kind: "multi", options: [] },
  { key: "channels", label: "Lead channel", kind: "multi", options: Object.values(LeadChannel) },
  { key: "leadStatuses", label: "Lead status", kind: "multi", options: Object.values(LeadStatus) },
] as const;

export type Conditions = {
  /** For DEAL_IDLE and RENEWAL_DUE. */
  days?: number;
  grades?: Grade[];
  stages?: StageKey[];
  sectors?: SectorKey[];
  /** Ngwee. */
  minAmount?: number;
  ownerIds?: string[];
  channels?: LeadChannel[];
  leadStatuses?: LeadStatus[];
};

export const ACTIONS = [
  { key: "CREATE_TASK", label: "Create a task for the owner" },
  { key: "NOTIFY", label: "Notify someone" },
  { key: "ASSIGN_OWNER", label: "Assign the owner" },
  { key: "SET_LEAD_STATUS", label: "Change the lead's status" },
  { key: "SEND_TEMPLATE", label: "Send an SMS template" },
] as const;

export type ActionKey = (typeof ACTIONS)[number]["key"];
export const ACTION_KEYS = ACTIONS.map((a) => a.key) as [ActionKey, ...ActionKey[]];

export type Action =
  | { type: "CREATE_TASK"; title: string; dueInDays: number }
  | { type: "NOTIFY"; who: "OWNER" | "MANAGER"; message: string }
  | { type: "ASSIGN_OWNER"; userId: string }
  | { type: "SET_LEAD_STATUS"; status: LeadStatus }
  | { type: "SEND_TEMPLATE"; templateId: string };

/** At most this many actions run for one event, across every rule it matches. */
export const MAX_ACTIONS_PER_EVENT = 10;
/** A change made by a rule may trigger other rules, this many steps deep and no further. */
export const MAX_CHAIN = 3;
/** The run log keeps the newest of these per rule on screen. */
export const RUN_LOG_SIZE = 20;

/** What is known about the record an event is about. Absent means unknown. */
export type Facts = {
  grade?: Grade | null;
  stage?: StageKey | null;
  sector?: SectorKey | null;
  amount?: number | null;
  ownerId?: string | null;
  channel?: LeadChannel | null;
  leadStatus?: LeadStatus | null;
  /** DEAL_IDLE: days since the last activity. RENEWAL_DUE: days until the renewal. */
  days?: number | null;
};

/** The record the actions act on. */
export type Target =
  | { kind: "lead"; id: string; ownerId: string | null; label: string; phone: string | null }
  | {
      kind: "opportunity";
      id: string;
      ownerId: string | null;
      label: string;
      accountId: string;
    }
  | { kind: "account"; id: string; ownerId: string | null; label: string };

export type AutomationEvent = {
  trigger: TriggerKey;
  entity: EntityKind;
  entityId: string;
  facts: Facts;
  target: Target;
  /** Rules whose actions led to this event, oldest first: the loop guard. */
  causedBy?: string[];
};

export type RuleLike = {
  id: string;
  trigger: string;
  enabled: boolean;
  conditions: Conditions;
};

function within<T>(allowed: readonly T[] | undefined, value: T | null | undefined): boolean {
  if (!allowed || allowed.length === 0) return true;
  return value !== null && value !== undefined && allowed.includes(value);
}

/** Whether a rule's trigger and every one of its conditions fit the event. */
export function ruleMatches(rule: RuleLike, event: AutomationEvent): boolean {
  if (!rule.enabled || rule.trigger !== event.trigger) return false;
  const c = rule.conditions;
  const f = event.facts;
  if (TRIGGERS_WITH_DAYS.includes(event.trigger)) {
    if (typeof c.days !== "number" || typeof f.days !== "number") return false;
    // Idle: at least N days quiet. Renewal: N days or fewer to go (and not already passed).
    if (event.trigger === "DEAL_IDLE" && f.days < c.days) return false;
    if (event.trigger === "RENEWAL_DUE" && (f.days > c.days || f.days < 0)) return false;
  }
  if (typeof c.minAmount === "number") {
    if (typeof f.amount !== "number" || f.amount < c.minAmount) return false;
  }
  return (
    within(c.grades, f.grade) &&
    within(c.stages, f.stage) &&
    within(c.sectors, f.sector) &&
    within(c.ownerIds, f.ownerId) &&
    within(c.channels, f.channel) &&
    within(c.leadStatuses, f.leadStatus)
  );
}

export type Planned<R> =
  | { rule: R; status: "RUN"; actions: Action[]; dropped: number }
  | { rule: R; status: "SKIPPED"; reason: string };

/**
 * Which rules run for an event and with which actions. A rule never runs on an event its own
 * actions caused, a chain stops after MAX_CHAIN steps, and one event runs at most
 * MAX_ACTIONS_PER_EVENT actions: rules are taken oldest first and the rest are skipped.
 */
export function planRun<R extends RuleLike & { actions: Action[] }>(
  rules: readonly R[],
  event: AutomationEvent,
): Planned<R>[] {
  const causedBy = event.causedBy ?? [];
  const plans: Planned<R>[] = [];
  let budget = MAX_ACTIONS_PER_EVENT;
  for (const rule of rules) {
    if (!ruleMatches(rule, event)) continue;
    if (causedBy.includes(rule.id)) {
      plans.push({ rule, status: "SKIPPED", reason: "Skipped: this rule caused the change." });
      continue;
    }
    if (causedBy.length >= MAX_CHAIN) {
      plans.push({
        rule,
        status: "SKIPPED",
        reason: `Skipped: rules already set off ${MAX_CHAIN} changes in a row.`,
      });
      continue;
    }
    if (budget <= 0) {
      plans.push({
        rule,
        status: "SKIPPED",
        reason: `Skipped: this change already ran ${MAX_ACTIONS_PER_EVENT} actions.`,
      });
      continue;
    }
    const actions = rule.actions.slice(0, budget);
    budget -= actions.length;
    plans.push({ rule, status: "RUN", actions, dropped: rule.actions.length - actions.length });
  }
  return plans;
}

/**
 * Timed triggers run once per record per stretch: a deal idle again after new activity counts
 * anew; an overdue task or a renewal counts once.
 */
export function timedRunDue(
  trigger: TriggerKey,
  lastRunAt: Date | null,
  since: Date | null,
): boolean {
  if (!lastRunAt) return true;
  if (trigger === "DEAL_IDLE") return since !== null && lastRunAt.getTime() < since.getTime();
  return false;
}

/** Whole days between two instants, rounded down. */
export function daysBetween(from: Date, to: Date): number {
  return Math.floor((to.getTime() - from.getTime()) / (24 * 60 * 60 * 1000));
}

/** Whether an action fits the trigger's record (a lead status change needs a lead). */
export function actionFits(action: Action, target: Target): string | null {
  if (action.type === "SET_LEAD_STATUS" && target.kind !== "lead") {
    return "Changing a lead's status only works on a lead.";
  }
  if (action.type === "SEND_TEMPLATE" && target.kind !== "lead") {
    return "Sending a template works on a lead, which has the phone number.";
  }
  return null;
}

/** What each trigger's actions act on, for the rule builder. */
export const TARGET_LABEL: Record<TriggerKey, string> = {
  LEAD_CREATED: "the lead",
  LEAD_STATUS_CHANGED: "the lead",
  MESSAGE_RECEIVED: "the lead",
  DEAL_STAGE_CHANGED: "the deal",
  DEAL_IDLE: "the deal",
  TASK_OVERDUE: "the task's lead, deal or account",
  CONTRACT_SIGNED: "the contract's account",
  RENEWAL_DUE: "the subscription's account",
};

/** Triggers whose record is always a lead: only these may change a lead's status or text it. */
export const LEAD_TRIGGERS: readonly TriggerKey[] = [
  "LEAD_CREATED",
  "LEAD_STATUS_CHANGED",
  "MESSAGE_RECEIVED",
];

/** Which conditions make sense for a trigger. */
export const CONDITIONS_FOR: Record<TriggerKey, readonly Exclude<keyof Conditions, "days">[]> = {
  LEAD_CREATED: ["grades", "sectors", "ownerIds", "channels", "leadStatuses"],
  LEAD_STATUS_CHANGED: ["grades", "sectors", "ownerIds", "channels", "leadStatuses"],
  MESSAGE_RECEIVED: ["grades", "sectors", "ownerIds", "channels", "leadStatuses"],
  DEAL_STAGE_CHANGED: ["grades", "stages", "sectors", "minAmount", "ownerIds"],
  DEAL_IDLE: ["grades", "stages", "sectors", "minAmount", "ownerIds"],
  TASK_OVERDUE: ["ownerIds"],
  CONTRACT_SIGNED: ["sectors", "ownerIds"],
  RENEWAL_DUE: ["sectors", "minAmount", "ownerIds"],
};

export type StarterRule = {
  name: string;
  trigger: TriggerKey;
  conditions: Conditions;
  actions: Action[];
};

/** Offered on the empty state; added switched off, so nothing runs until someone turns it on. */
export const STARTER_RULES: readonly StarterRule[] = [
  {
    name: "New lead: call within a day",
    trigger: "LEAD_CREATED",
    conditions: {},
    actions: [{ type: "CREATE_TASK", title: "Call the new lead", dueInDays: 1 }],
  },
  {
    name: "Deal quiet for 14 days: tell the owner",
    trigger: "DEAL_IDLE",
    conditions: { days: 14 },
    actions: [
      {
        type: "NOTIFY",
        who: "OWNER",
        message: "This deal has had no activity for two weeks. Plan the next step.",
      },
    ],
  },
  {
    name: "Renewal in 60 days: plan the call",
    trigger: "RENEWAL_DUE",
    conditions: { days: 60 },
    actions: [{ type: "CREATE_TASK", title: "Plan the renewal call", dueInDays: 7 }],
  },
];

// ---------- Rules in the organisation's words, and the ready-made ones (page review) ----------

/** What the organisation calls a lead, a deal and a contract, lower case: "visitor". */
export type RuleWords = { lead: string; deal: string; contract: string };

/**
 * The rule words for an organisation. Only words it names differently from B2B are swapped, so
 * a B2B organisation reads "lead", "deal" and "contract" as it always has.
 */
export function ruleWords(v: Vocabulary): RuleWords {
  const own = (noun: keyof RuleWords) =>
    v.nouns[noun].one === B2B_NOUNS[noun].one ? noun : word(v, noun, { lower: true });
  return { lead: own("lead"), deal: own("deal"), contract: own("contract") };
}

const cap = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * A trigger in words: the rule's own number of days in place of N, and the organisation's words
 * ("A journey has had no activity for 21 days"). Without a number, as in the picker before one
 * is typed, the N stays.
 */
export function triggerText(key: TriggerKey, words: RuleWords, days?: number | null): string {
  const label = triggerOf(key).label;
  const counted =
    typeof days === "number"
      ? label.replace("N days", `${days} ${days === 1 ? "day" : "days"}`)
      : label;
  return counted.replace(/\b(a|A) (lead|deal|contract)\b/g, (_, article: string, noun: string) => {
    const phrase = withArticle(words[noun as keyof RuleWords]);
    return article === "A" ? cap(phrase) : phrase;
  });
}

/** What one action does, as a phrase after "then". */
function actionPhrase(a: Action): string {
  switch (a.type) {
    case "CREATE_TASK":
      return `create the task "${a.title}"`;
    case "NOTIFY":
      return a.who === "OWNER" ? "tell the owner" : "tell their manager";
    case "ASSIGN_OWNER":
      return "assign an owner";
    case "SET_LEAD_STATUS":
      return "change the status";
    case "SEND_TEMPLATE":
      return "send an SMS template";
  }
}

/** A rule as one line: "When a lead is created, create the task "Call the new lead"." */
export function ruleSummary(
  rule: Pick<StarterRule, "trigger" | "conditions" | "actions">,
  words: RuleWords,
): string {
  const when = triggerText(rule.trigger, words, rule.conditions.days);
  return `When ${when.charAt(0).toLowerCase()}${when.slice(1)}, ${rule.actions.map(actionPhrase).join(" and ")}.`;
}

/** Triggers about contracts and renewals: offered only while Contracts is switched on. */
const CONTRACT_TRIGGERS: readonly TriggerKey[] = ["CONTRACT_SIGNED", "RENEWAL_DUE"];

/** The general ready-made rules, one per trigger, in the organisation's words. */
function generalPresets(w: RuleWords): StarterRule[] {
  const notify = (message: string): Action[] => [{ type: "NOTIFY", who: "OWNER", message }];
  return [
    {
      name: `New ${w.lead}: call within a day`,
      trigger: "LEAD_CREATED",
      conditions: {},
      actions: [{ type: "CREATE_TASK", title: `Call the new ${w.lead}`, dueInDays: 1 }],
    },
    {
      name: "A message came in: tell the owner",
      trigger: "MESSAGE_RECEIVED",
      conditions: {},
      actions: notify(`${cap(withArticle(w.lead))} has replied. Answer today.`),
    },
    {
      name: `${cap(w.deal)} quiet for 14 days: tell the owner`,
      trigger: "DEAL_IDLE",
      conditions: { days: 14 },
      actions: notify(`This ${w.deal} has had no activity for two weeks. Plan the next step.`),
    },
    {
      name: "Task overdue: tell the manager",
      trigger: "TASK_OVERDUE",
      conditions: {},
      actions: [
        {
          type: "NOTIFY",
          who: "MANAGER",
          message: "A task is overdue. Check whether it needs help or a new date.",
        },
      ],
    },
    {
      name: `${cap(w.contract)} signed: plan the welcome call`,
      trigger: "CONTRACT_SIGNED",
      conditions: {},
      actions: [{ type: "CREATE_TASK", title: "Plan the welcome call", dueInDays: 3 }],
    },
    {
      name: "Renewal in 60 days: plan the call",
      trigger: "RENEWAL_DUE",
      conditions: { days: 60 },
      actions: [{ type: "CREATE_TASK", title: "Plan the renewal call", dueInDays: 7 }],
    },
  ];
}

/** A ready-made rule, with the key its one-click add names it by. */
export type RulePreset = StarterRule & { key: string };

/** "Journey quiet for 21 days: tell the owner" -> "journey-quiet-for-21-days-tell-the-owner". */
export const presetKey = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

/**
 * The ready-made rules an organisation is offered, each added in one click (switched off): its
 * pack's own first, then a general one for every trigger the pack has none for, in its words.
 * Contract and renewal rules need Contracts switched on.
 */
export function rulePresets(org: {
  pack: string;
  vocabulary: Vocabulary;
  disabledFeatures: readonly FeatureKey[];
}): RulePreset[] {
  const allowed = (r: StarterRule) =>
    !CONTRACT_TRIGGERS.includes(r.trigger) || !org.disabledFeatures.includes("contracts");
  const own = kitFor(org.pack).rules.filter(allowed);
  const covered = new Set(own.map((r) => r.trigger));
  const general = generalPresets(ruleWords(org.vocabulary)).filter(
    (r) => allowed(r) && !covered.has(r.trigger),
  );
  const seen = new Set<string>();
  const out: RulePreset[] = [];
  for (const r of [...own, ...general]) {
    const key = presetKey(r.name);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ ...r, key });
  }
  return out;
}
