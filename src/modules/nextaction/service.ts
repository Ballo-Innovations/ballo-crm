// nextaction module - the rules (E21-06). One next best action per record, decided by rules in
// a table, first match wins. Pure: the facts come in, the action comes out.

const DAY = 24 * 60 * 60 * 1000;

export type SubjectType = "lead" | "opportunity" | "account";

/** What the rules look at for one record. Dates are instants; missing means never. */
export type NextActionFacts = {
  subject: SubjectType;
  /** Who the message is to: the contact's or lead's first name, else the record's name. */
  firstName: string;
  /** The record's name, for task titles. */
  name: string;
  /** Our last message out and their last reply. */
  lastOutAt: Date | null;
  lastInAt: Date | null;
  /** The last visit, meeting, demo or event with them, and whether anything followed it. */
  lastVisitAt: Date | null;
  followedUpSinceVisit: boolean;
  /** Deals: the stage's label, when the deal entered it, and whether the stage is open. */
  stage?: { label: string; enteredAt: Date; open: boolean };
  /** The nearest live contract's end date. */
  renewalAt: Date | null;
  /** Leads: still new and never contacted. */
  newLead?: { createdAt: Date };
  /** An open task is already waiting: the rules that file a task stand down. */
  hasOpenTask: boolean;
};

/** The organisation's words, for the drafted message and the reasons. */
export type NextActionWords = { deal: string; business: string };

export type NextAction = {
  /** Which rule; with the record, what a dismissal names. */
  rule: RuleKey;
  title: string;
  reason: string;
  /** Accepting files this task, due tomorrow, or opens the message to send. */
  accept: { kind: "task"; title: string } | { kind: "message"; draft: string };
};

export const NO_REPLY_DAYS = 3;
export const STAGE_AGING_DAYS = 21;
export const VISIT_FOLLOW_UP_DAYS = 1;
export const RENEWAL_DAYS = 60;
export const NEW_LEAD_HOURS = 4;

export const RULE_KEYS = ["renewal", "noReply", "visit", "aging", "newLead"] as const;
export type RuleKey = (typeof RULE_KEYS)[number];

const days = (from: Date, to: Date) => Math.floor((to.getTime() - from.getTime()) / DAY);
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

type Rule = {
  key: RuleKey;
  applies: (f: NextActionFacts, now: Date) => boolean;
  build: (f: NextActionFacts, now: Date, w: NextActionWords) => Omit<NextAction, "rule">;
};

/** The rules, most urgent first. The first that applies is the record's next best action. */
export const RULES: readonly Rule[] = [
  {
    key: "renewal",
    applies: (f, now) =>
      !!f.renewalAt &&
      f.renewalAt > now &&
      days(now, f.renewalAt) <= RENEWAL_DAYS &&
      !f.hasOpenTask,
    build: (f, now) => {
      const left = days(now, f.renewalAt!);
      return {
        title: "Start the renewal conversation",
        reason: `The contract ends in ${plural(left, "day")}.`,
        accept: { kind: "task", title: `Renewal: talk to ${f.name}` },
      };
    },
  },
  {
    key: "noReply",
    applies: (f, now) =>
      !!f.lastOutAt &&
      (!f.lastInAt || f.lastInAt < f.lastOutAt) &&
      days(f.lastOutAt, now) >= NO_REPLY_DAYS,
    build: (f, now, w) => ({
      title: "Send a gentle nudge",
      reason: `No reply in ${plural(days(f.lastOutAt!, now), "day")}.`,
      accept: {
        kind: "message",
        draft: `Hi ${f.firstName}, just checking you saw my last message. Happy to answer any questions about working with ${w.business}.`,
      },
    }),
  },
  {
    key: "visit",
    applies: (f, now) =>
      !!f.lastVisitAt &&
      !f.followedUpSinceVisit &&
      days(f.lastVisitAt, now) >= VISIT_FOLLOW_UP_DAYS,
    build: (f, now) => ({
      title: "Follow up on the visit",
      reason: `Nothing has followed the visit ${plural(days(f.lastVisitAt!, now), "day")} ago.`,
      accept: {
        kind: "message",
        draft: `Hi ${f.firstName}, thank you for your time the other day. Here is what we agreed, and the next step from our side.`,
      },
    }),
  },
  {
    key: "aging",
    applies: (f, now) =>
      !!f.stage?.open && days(f.stage.enteredAt, now) >= STAGE_AGING_DAYS && !f.hasOpenTask,
    build: (f, now, w) => ({
      title: `Move this ${w.deal} on`,
      reason: `In ${f.stage!.label} for ${plural(days(f.stage!.enteredAt, now), "day")}.`,
      accept: { kind: "task", title: `Agree the next step with ${f.name}` },
    }),
  },
  {
    key: "newLead",
    applies: (f, now) =>
      !!f.newLead &&
      !f.lastOutAt &&
      now.getTime() - f.newLead.createdAt.getTime() >= NEW_LEAD_HOURS * 60 * 60 * 1000,
    build: (f, _now, w) => ({
      title: "Say hello",
      reason: "New and not contacted yet.",
      accept: {
        kind: "message",
        draft: `Hi ${f.firstName}, thank you for getting in touch with ${w.business}. When is a good time to talk?`,
      },
    }),
  },
];

/**
 * The record's next best action, or null when nothing applies. Rules the person dismissed for
 * this record are skipped, so the next one can show.
 */
export function nextBestAction(
  f: NextActionFacts,
  now: Date,
  w: NextActionWords,
  dismissed: ReadonlySet<RuleKey> = new Set(),
): NextAction | null {
  for (const rule of RULES) {
    if (dismissed.has(rule.key) || !rule.applies(f, now)) continue;
    return { rule: rule.key, ...rule.build(f, now, w) };
  }
  return null;
}

/** What a dismissal is stored under (Dismissal.itemKey, kind NEXT_ACTION). */
export const dismissalKey = (type: SubjectType, id: string, rule: RuleKey) =>
  `${type}:${id}:${rule}`;
