// journeys module - multi-step nurture journeys (E21-14).
//
// Pure business logic - no DB access, no I/O. Unit tests: `service.test.ts`.
// A journey is a follow-up sequence (E14-06) that people can also enter by a trigger, that can
// branch on a reply or a stage, and that a person leaves on a reply, a stage change or an
// opt-out. The steps run in the comms tick (`campaigns/sequences.ts`); the rules are here.

export const JOURNEY_TRIGGERS = ["MANUAL", "LEAD_CREATED", "LEAD_STATUS", "DEAL_STAGE"] as const;
export type JourneyTrigger = (typeof JOURNEY_TRIGGERS)[number];

export const TRIGGER_LABEL: Record<JourneyTrigger, string> = {
  MANUAL: "Added by hand",
  LEAD_CREATED: "A new lead arrives",
  LEAD_STATUS: "A lead moves to a status",
  DEAL_STAGE: "A deal moves to a stage",
};

/** Triggers that name a status or stage. */
export const TRIGGERS_WITH_VALUE: readonly JourneyTrigger[] = ["LEAD_STATUS", "DEAL_STAGE"];

export const BRANCH_TESTS = ["REPLIED", "LEAD_STATUS", "DEAL_STAGE"] as const;
export type BranchTest = (typeof BRANCH_TESTS)[number];

export const BRANCH_LABEL: Record<BranchTest, string> = {
  REPLIED: "They have replied",
  LEAD_STATUS: "The lead's status is",
  DEAL_STAGE: "The deal's stage is",
};

export const isJourneyTrigger = (v: unknown): v is JourneyTrigger =>
  typeof v === "string" && (JOURNEY_TRIGGERS as readonly string[]).includes(v);
export const isBranchTest = (v: unknown): v is BranchTest =>
  typeof v === "string" && (BRANCH_TESTS as readonly string[]).includes(v);

/** The lead statuses a journey may wait for or test. */
export const JOURNEY_LEAD_STATUSES = [
  "NEW",
  "CONTACTED",
  "QUALIFIED",
  "DISQUALIFIED",
  "NURTURE",
] as const;

// ---------- What is known about the person when a step is due ----------

export type Facts = {
  /** They wrote back since they entered. */
  replied: boolean;
  /** Their lead's status, for a lead. */
  leadStatus: string | null;
  /** The stage of the deal that brought them in, or of the account's open deal. */
  dealStage: string | null;
  /** They are on the do-not-contact list or have withdrawn consent. */
  optedOut: boolean;
};

/**
 * Why the person leaves the journey now, or null when they stay. An opt-out always ends it; a
 * reply and a stage change end it when the journey says so.
 */
export function exitReason(
  journey: { stopOnReply: boolean; stopOnStage: boolean },
  enrolment: { stageAtEntry: string | null },
  facts: Facts,
): "Opted out" | "Replied" | "Stage changed" | null {
  if (facts.optedOut) return "Opted out";
  if (journey.stopOnReply && facts.replied) return "Replied";
  const stage = facts.leadStatus ?? facts.dealStage;
  if (
    journey.stopOnStage &&
    enrolment.stageAtEntry !== null &&
    stage !== null &&
    stage !== enrolment.stageAtEntry
  ) {
    return "Stage changed";
  }
  return null;
}

// ---------- Branches ----------

export type BranchStep = {
  order: number;
  branchOn: string | null;
  branchValue: string | null;
  branchToOrder: number | null;
};

/** Whether a branch's test holds for this person. An unknown test never holds. */
export function branchHolds(
  step: Pick<BranchStep, "branchOn" | "branchValue">,
  facts: Facts,
): boolean {
  if (step.branchOn === "REPLIED") return facts.replied;
  if (step.branchOn === "LEAD_STATUS") {
    return facts.leadStatus !== null && facts.leadStatus === step.branchValue;
  }
  if (step.branchOn === "DEAL_STAGE") {
    return facts.dealStage !== null && facts.dealStage === step.branchValue;
  }
  return false;
}

/**
 * Where a branch sends the person: to its target step when the test holds (no target ends the
 * journey), otherwise on to the next step. A target that is missing or not ahead of the branch
 * is treated as the end, so a journey can never loop.
 */
export function branchOutcome(
  step: BranchStep,
  orders: readonly number[],
  facts: Facts,
): { holds: boolean; next: number | null } {
  const following = [...orders].sort((a, b) => a - b).find((o) => o > step.order) ?? null;
  if (!branchHolds(step, facts)) return { holds: false, next: following };
  const target = step.branchToOrder;
  if (target === null || target <= step.order || !orders.includes(target)) {
    return { holds: true, next: null };
  }
  return { holds: true, next: target };
}

// ---------- Triggers ----------

export type JourneyEvent =
  | { kind: "LEAD_CREATED" }
  | { kind: "LEAD_STATUS"; status: string }
  | { kind: "DEAL_STAGE"; stage: string };

/** Whether an event puts its lead or deal's contact on this journey. */
export function triggerMatches(
  journey: { active: boolean; trigger: string; triggerValue: string | null },
  event: JourneyEvent,
): boolean {
  if (!journey.active || journey.trigger !== event.kind) return false;
  if (event.kind === "LEAD_STATUS") return journey.triggerValue === event.status;
  if (event.kind === "DEAL_STAGE") return journey.triggerValue === event.stage;
  return true;
}

// ---------- Checking a journey before it is saved ----------

export type StepInput = {
  action: string;
  branchOn?: string | null;
  branchValue?: string | null;
  /** The position (from 0) of the step a branch jumps to; null ends the journey. */
  branchTo?: number | null;
};

/**
 * What is wrong with a journey's shape, or null. Checked on save and on a Brutus draft: a
 * branch names a test, a value where the test needs one and a later step; a trigger that
 * needs a status or stage has one; a journey that only branches does nothing.
 */
export function journeyProblem(input: {
  trigger: string;
  triggerValue: string | null;
  steps: readonly StepInput[];
}): string | null {
  if (!isJourneyTrigger(input.trigger)) return "Choose how people enter the journey.";
  if (TRIGGERS_WITH_VALUE.includes(input.trigger) && !input.triggerValue) {
    return input.trigger === "LEAD_STATUS"
      ? "Choose the lead status that starts the journey."
      : "Choose the deal stage that starts the journey.";
  }
  if (!input.steps.some((s) => s.action !== "BRANCH")) {
    return "Add a message or a task: a journey of branches does nothing.";
  }
  for (const [i, s] of input.steps.entries()) {
    if (s.action !== "BRANCH") continue;
    const n = i + 1;
    if (!isBranchTest(s.branchOn)) return `Step ${n}: choose what the branch tests.`;
    if (s.branchOn !== "REPLIED" && !s.branchValue) {
      return `Step ${n}: choose the ${s.branchOn === "LEAD_STATUS" ? "status" : "stage"} to test.`;
    }
    const to = s.branchTo ?? null;
    if (to !== null && (!Number.isInteger(to) || to <= i || to >= input.steps.length)) {
      return `Step ${n}: a branch can only jump to a later step.`;
    }
  }
  return null;
}

// ---------- Reading a journey back ----------

const days = (n: number) =>
  n === 0 ? "Straight away" : `After ${n} working ${n === 1 ? "day" : "days"}`;

export type DescribedStep = {
  waitDays: number;
  action: string;
  templateName?: string | null;
  taskTitle?: string | null;
  branchOn?: string | null;
  branchValue?: string | null;
  branchTo?: number | null;
};

/** The journey as lines a person reads before saving it. `nameOf` turns a key into its name. */
export function describeJourney(
  journey: {
    trigger: string;
    triggerValue: string | null;
    stopOnReply: boolean;
    stopOnStage: boolean;
    steps: readonly DescribedStep[];
  },
  nameOf: (key: string) => string = (k) => k,
): string[] {
  const lines: string[] = [];
  const t = isJourneyTrigger(journey.trigger) ? journey.trigger : "MANUAL";
  lines.push(
    t === "MANUAL"
      ? "People enter when someone adds them"
      : t === "LEAD_CREATED"
        ? "A lead enters when it arrives"
        : t === "LEAD_STATUS"
          ? `A lead enters when its status becomes ${nameOf(journey.triggerValue ?? "")}`
          : `A deal's contact enters when the deal reaches ${nameOf(journey.triggerValue ?? "")}`,
  );
  journey.steps.forEach((s, i) => {
    const n = i + 1;
    if (s.action === "BRANCH") {
      const test =
        s.branchOn === "REPLIED"
          ? "they have replied"
          : s.branchOn === "LEAD_STATUS"
            ? `the lead's status is ${nameOf(s.branchValue ?? "")}`
            : `the deal's stage is ${nameOf(s.branchValue ?? "")}`;
      const to = s.branchTo ?? null;
      lines.push(
        `${n}. ${days(s.waitDays)}: if ${test}, ${to === null ? "end the journey" : `go to step ${to + 1}`}; otherwise carry on`,
      );
    } else if (s.action === "CREATE_TASK") {
      lines.push(`${n}. ${days(s.waitDays)}: create a task, "${s.taskTitle ?? "Follow up"}"`);
    } else {
      lines.push(`${n}. ${days(s.waitDays)}: send ${s.templateName ?? "a message"}`);
    }
  });
  const exits = ["they opt out"];
  if (journey.stopOnReply) exits.unshift("they reply");
  if (journey.stopOnStage) exits.push("their status or stage changes");
  lines.push(`People leave when ${exits.join(", ").replace(/, ([^,]*)$/, " or $1")}`);
  return lines;
}

// ---------- A journey from a sentence (Brutus drafts, a person reviews and saves) ----------

export type DraftContext = {
  templates: { id: string; name: string; channel: string }[];
  stages: { key: string; name: string }[];
};

export type DraftJourney = {
  name: string;
  description: string;
  trigger: JourneyTrigger;
  triggerValue: string | null;
  stopOnReply: boolean;
  stopOnStage: boolean;
  steps: {
    waitDays: number;
    action: "SEND_TEMPLATE" | "CREATE_TASK" | "BRANCH";
    templateId: string | null;
    taskKind: string | null;
    taskTitle: string | null;
    branchOn: BranchTest | null;
    branchValue: string | null;
    branchTo: number | null;
  }[];
};

export type DraftOutcome =
  | { ok: true; journey: DraftJourney }
  | { ok: true; cannot: string }
  | { ok: false; reason: string };

const list = (items: string[]) => items.join(", ") || "none";

/** What Brutus is asked: the sentence, the shape, the organisation's own lists, JSON only. */
export function buildJourneyPrompt(sentence: string, ctx: DraftContext): string {
  return [
    "Turn the manager's sentence into one follow-up journey for a CRM, or say it cannot be done.",
    `Sentence: "${sentence}"`,
    "",
    `Triggers (how people enter): ${list(JOURNEY_TRIGGERS.map((t) => `${t} (${TRIGGER_LABEL[t]})`))}.`,
    `  LEAD_STATUS needs "triggerValue", one of: ${list([...JOURNEY_LEAD_STATUSES])}.`,
    `  DEAL_STAGE needs "triggerValue", a stage key: ${list(ctx.stages.map((s) => `${s.key} (${s.name})`))}.`,
    'Steps (one to ten), each with "waitDays" (working days to wait first, 0 to 60) and an action:',
    `  SEND_TEMPLATE {"templateId"}, a template by id: ${list(ctx.templates.map((t) => `${t.id} (${t.name}, ${t.channel})`))}.`,
    '  CREATE_TASK {"taskTitle", "taskKind": CALL, EMAIL, MEETING or TODO}.',
    '  BRANCH {"branchOn": REPLIED, LEAD_STATUS or DEAL_STAGE, "branchValue" (the status or stage key, not for REPLIED), "branchTo": the position from 0 of a LATER step to jump to when it holds, or null to end the journey}.',
    '"stopOnReply": true ends the journey when the person replies (use false only when a step branches on REPLIED). "stopOnStage": true ends it when their status or stage changes.',
    "",
    "Use only the ids, keys and values listed. Do not invent a template: if the sentence needs a message and no listed template fits, use CREATE_TASK asking a person to write it.",
    'If the sentence needs something these cannot do, reply {"journey": null, "cannot": "<one short sentence saying what cannot be done>"}.',
    'Otherwise reply {"journey": {"name": "<short name>", "description": "<one line>", "trigger": "...", "triggerValue": null, "stopOnReply": true, "stopOnStage": false, "steps": [{"waitDays": 0, "action": "..."}]}}.',
    "Reply with the JSON only.",
  ].join("\n");
}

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
const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const TASK_KINDS = ["CALL", "EMAIL", "MEETING", "TODO"];

/**
 * Brutus's reply as a journey. Anything it names that the organisation does not have (a
 * template, a stage, a status), or a shape the builder would refuse, makes the whole reply
 * unusable: it is refused, never repaired.
 */
export function parseJourneyDraft(text: string, ctx: DraftContext): DraftOutcome {
  const reply = jsonOf(text);
  if (!isRecord(reply)) return { ok: false, reason: "The reply is not JSON." };
  if (reply.journey === null || reply.journey === undefined) {
    const cannot = str(reply.cannot, 300);
    return cannot ? { ok: true, cannot } : { ok: false, reason: "No journey and no reason." };
  }
  if (!isRecord(reply.journey)) return { ok: false, reason: "The journey is not an object." };
  const j = reply.journey;
  const name = str(j.name, 80);
  if (!name) return { ok: false, reason: "The journey has no name." };
  if (!isJourneyTrigger(j.trigger)) return { ok: false, reason: "Unknown trigger." };
  const triggerValue = TRIGGERS_WITH_VALUE.includes(j.trigger) ? str(j.triggerValue, 64) : "";
  const stageKeys = ctx.stages.map((s) => s.key);
  const statuses: readonly string[] = JOURNEY_LEAD_STATUSES;
  if (j.trigger === "LEAD_STATUS" && !statuses.includes(triggerValue)) {
    return { ok: false, reason: "The trigger's status is not a lead status." };
  }
  if (j.trigger === "DEAL_STAGE" && !stageKeys.includes(triggerValue)) {
    return { ok: false, reason: "The trigger's stage is not one of the organisation's." };
  }
  if (!Array.isArray(j.steps) || j.steps.length < 1 || j.steps.length > 10) {
    return { ok: false, reason: "A journey has one to ten steps." };
  }
  const steps: DraftJourney["steps"] = [];
  for (const raw of j.steps) {
    if (!isRecord(raw)) return { ok: false, reason: "A step is not an object." };
    const waitDays = Number(raw.waitDays ?? 0);
    if (!Number.isInteger(waitDays) || waitDays < 0 || waitDays > 60) {
      return { ok: false, reason: "A wait is 0 to 60 working days." };
    }
    const blank = {
      waitDays,
      templateId: null,
      taskKind: null,
      taskTitle: null,
      branchOn: null,
      branchValue: null,
      branchTo: null,
    };
    if (raw.action === "SEND_TEMPLATE") {
      const templateId = str(raw.templateId, 64);
      if (!ctx.templates.some((t) => t.id === templateId)) {
        return { ok: false, reason: "The template is not one of the organisation's." };
      }
      steps.push({ ...blank, action: "SEND_TEMPLATE", templateId });
    } else if (raw.action === "CREATE_TASK") {
      const taskTitle = str(raw.taskTitle, 140);
      if (!taskTitle) return { ok: false, reason: "A task has no title." };
      const kind = str(raw.taskKind, 20).toUpperCase();
      steps.push({
        ...blank,
        action: "CREATE_TASK",
        taskTitle,
        taskKind: TASK_KINDS.includes(kind) ? kind : "CALL",
      });
    } else if (raw.action === "BRANCH") {
      if (!isBranchTest(raw.branchOn)) return { ok: false, reason: "Unknown branch test." };
      const branchValue = raw.branchOn === "REPLIED" ? null : str(raw.branchValue, 64);
      if (raw.branchOn === "LEAD_STATUS" && !statuses.includes(branchValue ?? "")) {
        return { ok: false, reason: "A branch's status is not a lead status." };
      }
      if (raw.branchOn === "DEAL_STAGE" && !stageKeys.includes(branchValue ?? "")) {
        return { ok: false, reason: "A branch's stage is not one of the organisation's." };
      }
      const to = raw.branchTo === null || raw.branchTo === undefined ? null : Number(raw.branchTo);
      steps.push({ ...blank, action: "BRANCH", branchOn: raw.branchOn, branchValue, branchTo: to });
    } else {
      return { ok: false, reason: "Unknown step action." };
    }
  }
  const journey: DraftJourney = {
    name,
    description: str(j.description, 300),
    trigger: j.trigger,
    triggerValue: triggerValue || null,
    stopOnReply: j.stopOnReply !== false,
    stopOnStage: j.stopOnStage === true,
    steps,
  };
  const problem = journeyProblem(journey);
  if (problem) return { ok: false, reason: problem };
  // A branch on a reply can never hold in a journey a reply ends.
  if (journey.stopOnReply && steps.some((s) => s.branchOn === "REPLIED")) {
    return { ok: false, reason: "A branch on a reply needs stopOnReply to be false." };
  }
  return { ok: true, journey };
}
