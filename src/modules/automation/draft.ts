// automation module - a rule from plain words (E21-07). Pure: the prompt Brutus gets, the check
// on its reply and the rule read back as steps. Brutus only drafts: the admin reviews the rule
// in the usual form and saves it, switched off. A reply that names a trigger, stage, owner or
// template the organisation does not have is refused, never repaired.

import { ruleInputSchemaFor } from "./types";
import {
  ACTIONS,
  CONDITIONS,
  TRIGGERS,
  TRIGGERS_WITH_DAYS,
  triggerOf,
  type Action,
  type Conditions,
  type TriggerKey,
} from "./service";

type Named = { key: string; name: string };
type Person = { id: string; name: string };

/** What the organisation has that a rule may name. */
export type DraftContext = {
  currency: string;
  /** E21-02: deal values are counts, not money. */
  counts?: boolean;
  stages: Named[];
  sectors: Named[];
  owners: Person[];
  templates: Person[];
};

export type DraftRule = {
  name: string;
  trigger: TriggerKey;
  conditions: Conditions;
  actions: Action[];
};

export type DraftOutcome =
  { ok: true; rule: DraftRule } | { ok: true; cannot: string } | { ok: false; reason: string };

const list = (items: string[]) => items.join(", ");

/** What Brutus is asked: the sentence, the schema, the organisation's own lists, JSON only. */
export function buildRulePrompt(sentence: string, ctx: DraftContext): string {
  const conditionKeys = CONDITIONS.map((c) => c.key);
  return [
    "Turn the admin's sentence into one automation rule for a CRM, or say it cannot be done.",
    `Sentence: "${sentence}"`,
    "",
    `Triggers (when it runs): ${list(TRIGGERS.map((t) => `${t.key} (${t.label})`))}.`,
    `${list([...TRIGGERS_WITH_DAYS])} need "days": a whole number of days.`,
    `Conditions (all optional, only these keys): ${list(conditionKeys)}.`,
    `  stages, by key: ${list(ctx.stages.map((s) => `${s.key} (${s.name})`)) || "none"}.`,
    `  sectors, by key: ${list(ctx.sectors.map((s) => `${s.key} (${s.name})`)) || "none"}.`,
    `  ownerIds, by id: ${list(ctx.owners.map((o) => `${o.id} (${o.name})`)) || "none"}.`,
    ctx.counts
      ? "  minAmount: a whole number, the deal's count at least."
      : `  minAmount: a number in ${ctx.currency}, the deal amount at least.`,
    "  grades: PLATINUM, GOLD, SILVER, BRONZE. channels and leadStatuses: the CRM's lead values.",
    `Actions (one to five): ${list(ACTIONS.map((a) => `${a.key} (${a.label})`))}.`,
    '  CREATE_TASK {"title", "dueInDays"}; NOTIFY {"who": "OWNER" or "MANAGER", "message"};',
    '  ASSIGN_OWNER {"userId"}; SET_LEAD_STATUS {"status": NEW, CONTACTED, QUALIFIED or',
    '  DISQUALIFIED}; SEND_TEMPLATE {"templateId"}. The last two only on lead triggers.',
    `  templates, by id: ${list(ctx.templates.map((t) => `${t.id} (${t.name})`)) || "none"}.`,
    "",
    "Use only the keys, ids and values listed. Do not invent anything that is not listed.",
    'If the sentence needs something these cannot do, reply {"rule": null, "cannot": "<one short sentence saying what cannot be done>"}.',
    'Otherwise reply {"rule": {"name": "<short name>", "trigger": "...", "days": 0, "conditions": {}, "actions": [{"type": "..."}]}}.',
    "Reply with the JSON only.",
  ].join("\n");
}

/** The JSON object in a reply, with any code fence around it taken off. */
function jsonOf(text: string): unknown {
  const body = text
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "");
  try {
    return JSON.parse(body);
  } catch {
    return undefined;
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * Brutus's reply as a rule, checked as the rule form's own input is, then against the
 * organisation's lists. Amounts come in the main unit and go out in minor units.
 */
export function parseRuleDraft(text: string, ctx: DraftContext): DraftOutcome {
  const reply = jsonOf(text);
  if (!isRecord(reply)) return { ok: false, reason: "The reply is not JSON." };
  if (reply.rule === null || reply.rule === undefined) {
    const cannot = typeof reply.cannot === "string" ? reply.cannot.trim().slice(0, 300) : "";
    return cannot ? { ok: true, cannot } : { ok: false, reason: "No rule and no reason." };
  }
  if (!isRecord(reply.rule)) return { ok: false, reason: "The rule is not an object." };
  const r = reply.rule;
  const parsed = ruleInputSchemaFor(ctx.currency, ctx.counts).safeParse({
    name: r.name,
    trigger: r.trigger,
    days: TRIGGERS_WITH_DAYS.includes(r.trigger as TriggerKey) ? r.days : undefined,
    conditions: isRecord(r.conditions) ? r.conditions : {},
    actions: r.actions,
  });
  if (!parsed.success) return { ok: false, reason: parsed.error.issues[0]?.message ?? "Invalid." };
  const rule = parsed.data;

  const known = (values: string[] | undefined, allowed: string[]) =>
    (values ?? []).every((v) => allowed.includes(v));
  const owners = ctx.owners.map((o) => o.id);
  if (
    !known(
      rule.conditions.stages,
      ctx.stages.map((s) => s.key),
    )
  ) {
    return { ok: false, reason: "A stage is not one of the organisation's." };
  }
  if (
    !known(
      rule.conditions.sectors,
      ctx.sectors.map((s) => s.key),
    )
  ) {
    return { ok: false, reason: "A sector is not one of the organisation's." };
  }
  if (!known(rule.conditions.ownerIds, owners)) {
    return { ok: false, reason: "An owner is not one of the organisation's." };
  }
  for (const a of rule.actions) {
    if (a.type === "ASSIGN_OWNER" && !owners.includes(a.userId)) {
      return { ok: false, reason: "The new owner is not one of the organisation's." };
    }
    if (a.type === "SEND_TEMPLATE" && !ctx.templates.some((t) => t.id === a.templateId)) {
      return { ok: false, reason: "The template is not one of the organisation's." };
    }
  }
  return { ok: true, rule };
}

const nameOf = (items: Named[] | Person[], key: string) =>
  (items as { key?: string; id?: string; name: string }[]).find((i) => (i.key ?? i.id) === key)
    ?.name ?? key;
const plain = (value: string) => value.charAt(0) + value.slice(1).toLowerCase().replace(/_/g, " ");
const either = (items: string[]) =>
  items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} or ${items.at(-1)}`;

/** The rule as steps a person reads before saving it: when, only if, then. */
export function describeRule(
  rule: DraftRule,
  ctx: Omit<DraftContext, "currency">,
  money: (minor: number) => string,
): string[] {
  const t = triggerOf(rule.trigger);
  const when = t.label.replace("N days", `${rule.conditions.days ?? "N"} days`);
  const steps = [`When ${when.charAt(0).toLowerCase()}${when.slice(1)}`];
  const c = rule.conditions;
  if (c.grades?.length) steps.push(`Only if the grade is ${either(c.grades.map(plain))}`);
  if (c.stages?.length) {
    steps.push(`Only if the deal stage is ${either(c.stages.map((s) => nameOf(ctx.stages, s)))}`);
  }
  if (c.sectors?.length) {
    steps.push(`Only if the sector is ${either(c.sectors.map((s) => nameOf(ctx.sectors, s)))}`);
  }
  if (typeof c.minAmount === "number") {
    steps.push(`Only if the deal is at least ${money(c.minAmount)}`);
  }
  if (c.ownerIds?.length) {
    steps.push(`Only if the owner is ${either(c.ownerIds.map((o) => nameOf(ctx.owners, o)))}`);
  }
  if (c.channels?.length) steps.push(`Only if the lead came by ${either(c.channels.map(plain))}`);
  if (c.leadStatuses?.length) {
    steps.push(`Only if the lead's status is ${either(c.leadStatuses.map(plain))}`);
  }
  for (const a of rule.actions) {
    if (a.type === "CREATE_TASK") {
      const due =
        a.dueInDays === 0
          ? "due today"
          : `due in ${a.dueInDays} ${a.dueInDays === 1 ? "day" : "days"}`;
      steps.push(`Then create a task for the owner: "${a.title}", ${due}`);
    } else if (a.type === "NOTIFY") {
      steps.push(`Then tell ${a.who === "OWNER" ? "the owner" : "their manager"}: "${a.message}"`);
    } else if (a.type === "ASSIGN_OWNER") {
      steps.push(`Then make ${nameOf(ctx.owners, a.userId)} the owner`);
    } else if (a.type === "SET_LEAD_STATUS") {
      steps.push(`Then set the lead's status to ${plain(a.status)}`);
    } else {
      steps.push(`Then send the SMS template ${nameOf(ctx.templates, a.templateId)}`);
    }
  }
  return steps;
}
