// dealrisk module - deal risk flags from what was said (E16-06).
//
// Pure business logic - no DB access, no I/O. Unit tests: `service.test.ts`.
// The rules are a table (`RISK_RULES`), each a pure function over one deal: its confirmed
// conversation summaries and its timeline. A flag always carries the words that caused it.
// Flags are advice on a deal. They never change its score, which stays per the scoring spec.

import type { Line, PersonLine, Segment, StepLine } from "@/modules/conversations/service";

export const RISK_KEYS = [
  "NO_DECISION_MAKER",
  "PRICE_NO_FOLLOW_UP",
  "COMPETITOR_NAMED",
  "NEXT_STEP_NO_TASK",
  "DATE_BEFORE_CLOSE",
] as const;
export type RiskKey = (typeof RISK_KEYS)[number];

/** How an Insight row says it is a risk flag, and which rule raised it. */
export const RISK_TYPE_PREFIX = "RISK_";
export const riskType = (key: RiskKey) => `${RISK_TYPE_PREFIX}${key}`;
export const riskKeyOf = (type: string): RiskKey | null =>
  RISK_KEYS.find((k) => riskType(k) === type) ?? null;

export const RISK_LABEL: Record<RiskKey, string> = {
  NO_DECISION_MAKER: "No decision-maker in the last three conversations",
  PRICE_NO_FOLLOW_UP: "Price raised, no follow-up",
  COMPETITOR_NAMED: "A competitor was named",
  NEXT_STEP_NO_TASK: "Next step agreed, no task",
  DATE_BEFORE_CLOSE: "The buyer's date is before the close date",
};

/** How many conversations the decision-maker rule looks back over. */
export const CONVERSATIONS_CHECKED = 3;
/** Days after a price is raised before the lack of a follow-up is a risk. */
export const FOLLOW_UP_DAYS = 5;
const DAY = 86_400_000;
const QUOTE_CHARS = 400;

/** One confirmed conversation on the deal. */
export type RiskConversation = {
  eventId: string;
  occurredAt: Date;
  /** The contact the call or meeting was logged with. */
  contactName: string | null;
  segments: readonly Segment[];
  nextSteps: readonly StepLine[];
  objections: readonly Line[];
  people: readonly PersonLine[];
};

export type RiskDeal = {
  id: string;
  name: string;
  closeDate: Date;
  /** Confirmed conversations, in any order. */
  conversations: readonly RiskConversation[];
  /** When each task on the deal was created. */
  taskTimes: readonly Date[];
  /** When each engagement on the deal's timeline happened (calls, emails, meetings, notes). */
  activityTimes: readonly Date[];
  /** The people on the buying committee who decide (economic buyers). */
  decisionMakers: readonly string[];
  /** The organisation's competitors, by name. */
  competitors: readonly string[];
};

export type RiskFlag = {
  rule: RiskKey;
  dealId: string;
  title: string;
  body: string;
  /** The words that caused the flag. */
  quote: string;
  /** One flag per rule and cause: a second run does not raise it again. */
  dedupeKey: string;
};

const keyOf = (rule: RiskKey, dealId: string, cause: string) => `risk:${rule}:${dealId}:${cause}`;

const quoteOf = (s: Segment) =>
  `${s.speaker ? `${s.speaker}: ` : ""}${s.text}`.slice(0, QUOTE_CHARS);

const newestFirst = (c: readonly RiskConversation[]) =>
  [...c].sort((a, b) => b.occurredAt.getTime() - a.occurredAt.getTime());

/** "7 Dec 2026", in UTC so a test and a server agree. */
export function dayLabel(d: Date): string {
  return d.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

const nameParts = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^\p{L}]+/gu, " ")
    .split(" ")
    .filter((p) => p.length >= 3 && !["mrs", "miss", "the"].includes(p));

/** Whether `said` names the person `full`: every part of what was said is part of their name. */
export function namesPerson(said: string, full: string): boolean {
  const a = nameParts(said);
  const b = nameParts(full);
  return a.length > 0 && a.every((p) => b.includes(p));
}

/** Everyone a conversation involved: who it was logged with, who spoke, who was named. */
export function participantsOf(c: RiskConversation): string[] {
  return [
    ...new Set(
      [c.contactName, ...c.segments.map((s) => s.speaker), ...c.people.map((p) => p.name)].flatMap(
        (n) => (n && n.trim() ? [n.trim()] : []),
      ),
    ),
  ];
}

// ---------- Rule 1: no decision-maker on the last three conversations ----------

function noDecisionMaker(deal: RiskDeal): RiskFlag[] {
  const last = newestFirst(deal.conversations).slice(0, CONVERSATIONS_CHECKED);
  if (last.length < CONVERSATIONS_CHECKED) return [];
  const involved = last.some((c) =>
    participantsOf(c).some((p) => deal.decisionMakers.some((d) => namesPerson(p, d))),
  );
  if (involved) return [];
  const who = last.map((c) => {
    const people = participantsOf(c).filter((p) => p.toLowerCase() !== "me");
    return `${dayLabel(c.occurredAt)}: ${people.length ? people.join(", ") : "nobody named"}`;
  });
  return [
    {
      rule: "NO_DECISION_MAKER",
      dealId: deal.id,
      title: `${deal.name}: no decision-maker in the last three conversations`,
      body: deal.decisionMakers.length
        ? `None of the last three conversations involved ${deal.decisionMakers.join(" or ")}.`
        : "The buying committee has no economic buyer yet, and the last three conversations named none.",
      quote: who.join("\n").slice(0, QUOTE_CHARS),
      dedupeKey: keyOf("NO_DECISION_MAKER", deal.id, last[0]!.eventId),
    },
  ];
}

// ---------- Rule 2: price raised with no follow-up in five days ----------

export const PRICE_WORDS =
  /\b(price|prices|pricing|priced|cost|costs|expensive|budget|discount|cheaper|too high|afford|affordable)\b/i;

function priceNoFollowUp(deal: RiskDeal, now: Date): RiskFlag[] {
  const out: RiskFlag[] = [];
  for (const c of deal.conversations) {
    const due = c.occurredAt.getTime() + FOLLOW_UP_DAYS * DAY;
    if (now.getTime() < due) continue;
    // The objection Brutus recorded, else the first passage that talks about price.
    const objection = c.objections.find((o) => PRICE_WORDS.test(o.text));
    const passage =
      (objection ? c.segments[objection.segment] : undefined) ??
      c.segments.find((s) => PRICE_WORDS.test(s.text));
    if (!passage) continue;
    const after = (t: Date) => t.getTime() > c.occurredAt.getTime();
    if (deal.taskTimes.some(after) || deal.activityTimes.some(after)) continue;
    const days = Math.floor((now.getTime() - c.occurredAt.getTime()) / DAY);
    out.push({
      rule: "PRICE_NO_FOLLOW_UP",
      dealId: deal.id,
      title: `${deal.name}: price raised, no follow-up in ${days} days`,
      body: `Price came up on ${dayLabel(c.occurredAt)} and nothing has been logged or planned on the deal since.`,
      quote: quoteOf(passage),
      dedupeKey: keyOf("PRICE_NO_FOLLOW_UP", deal.id, c.eventId),
    });
  }
  return out;
}

// ---------- Rule 3: a competitor named ----------

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The competitor a passage names, as a whole word or phrase, or null. */
export function competitorIn(text: string, competitors: readonly string[]): string | null {
  return (
    competitors.find((name) => {
      const n = name.trim();
      return (
        n.length >= 2 &&
        new RegExp(`(^|[^\\p{L}\\p{N}])${escape(n)}($|[^\\p{L}\\p{N}])`, "iu").test(text)
      );
    }) ?? null
  );
}

function competitorNamed(deal: RiskDeal): RiskFlag[] {
  const out: RiskFlag[] = [];
  for (const c of deal.conversations) {
    const seen = new Set<string>();
    for (const s of c.segments) {
      const name = competitorIn(s.text, deal.competitors);
      if (!name || seen.has(name)) continue;
      seen.add(name);
      out.push({
        rule: "COMPETITOR_NAMED",
        dealId: deal.id,
        title: `${deal.name}: ${name} was named`,
        body: `${name} came up on ${dayLabel(c.occurredAt)}. Check the battlecard before the next conversation.`,
        quote: quoteOf(s),
        dedupeKey: keyOf("COMPETITOR_NAMED", deal.id, `${c.eventId}:${name.toLowerCase()}`),
      });
    }
  }
  return out;
}

// ---------- Rule 4: a next step agreed but no task ----------

function nextStepNoTask(deal: RiskDeal): RiskFlag[] {
  const out: RiskFlag[] = [];
  for (const c of deal.conversations) {
    const step = c.nextSteps[0];
    if (!step) continue;
    if (deal.taskTimes.some((t) => t.getTime() >= c.occurredAt.getTime())) continue;
    const passage = c.segments[step.segment];
    out.push({
      rule: "NEXT_STEP_NO_TASK",
      dealId: deal.id,
      title: `${deal.name}: a next step was agreed, but there is no task`,
      body: `Agreed on ${dayLabel(c.occurredAt)}: ${step.text}${/[.!?]$/.test(step.text) ? "" : "."} No task has been added to the deal since.`,
      quote: passage ? quoteOf(passage) : step.text,
      dedupeKey: keyOf("NEXT_STEP_NO_TASK", deal.id, c.eventId),
    });
  }
  return out;
}

// ---------- Rule 5: the buyer's stated date is earlier than the close date ----------

const MONTHS = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];
const MONTH = `(${MONTHS.join("|")}|${MONTHS.map((m) => m.slice(0, 3)).join("|")}|sept)`;
const monthIndex = (word: string) => MONTHS.findIndex((m) => m.startsWith(word.slice(0, 3)));

/** Words that make a date in a passage a date the buyer needs something by. */
export const DEADLINE_WORDS =
  /\b(need|needs|needed|want|wants|must|have to|has to|deadline|go live|live by|in place|up and running|installed|ready|launch|opening|opens|move in|moving in|start by|starts)\b/i;

const utc = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d));

/** The year a date with none is in: this year if it is still to come, else next year. */
function yearFor(month: number, day: number, said: Date): number {
  const y = said.getUTCFullYear();
  return utc(y, month, day).getTime() >= said.getTime() - DAY ? y : y + 1;
}

/**
 * The dates a passage states, read as the latest day they could mean, so a flag is not raised
 * on a guess: "by March" is the end of March, "before March" the end of February. A date with
 * no year is the next one after the conversation. Numeric dates are day/month/year.
 */
export function statedDates(text: string, said: Date): Date[] {
  const t = ` ${text.toLowerCase().replace(/[,.]/g, " ").replace(/\s+/g, " ")} `;
  const out: Date[] = [];
  const taken: [number, number][] = [];
  const free = (m: RegExpMatchArray) => {
    const a = m.index ?? 0;
    const b = a + m[0].length;
    if (taken.some(([x, y]) => a < y && b > x)) return false;
    taken.push([a, b]);
    return true;
  };
  const withYear = (month: number, day: number, year: string | undefined) =>
    utc(year ? Number(year) : yearFor(month, day, said), month, day);

  for (const m of t.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b/g)) {
    if (free(m)) out.push(utc(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  }
  for (const m of t.matchAll(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/g)) {
    if (free(m)) out.push(utc(Number(m[3]), Number(m[2]) - 1, Number(m[1])));
  }
  const dayMonth = new RegExp(
    `\\b(\\d{1,2})(?:st|nd|rd|th)? (?:of )?${MONTH}\\b(?: (\\d{4}))?`,
    "g",
  );
  for (const m of t.matchAll(dayMonth)) {
    if (free(m)) out.push(withYear(monthIndex(m[2]!), Number(m[1]), m[3]));
  }
  const monthDay = new RegExp(`\\b${MONTH} (\\d{1,2})(?:st|nd|rd|th)?\\b(?: (\\d{4}))?`, "g");
  for (const m of t.matchAll(monthDay)) {
    if (free(m)) out.push(withYear(monthIndex(m[1]!), Number(m[2]), m[3]));
  }
  const before = new RegExp(`\\bbefore (?:the end of )?${MONTH}\\b(?: (\\d{4}))?`, "g");
  for (const m of t.matchAll(before)) {
    if (!free(m)) continue;
    const month = monthIndex(m[1]!);
    const endOf = m[0].includes("end of");
    // "before March" is the last day of February; "before the end of March" is 31 March.
    const year = m[2] ? Number(m[2]) : yearFor(month, 1, said);
    out.push(endOf ? utc(year, month + 1, 0) : utc(year, month, 0));
  }
  const within = new RegExp(`\\b(?:by|in|during|end of|early|mid) ${MONTH}\\b(?: (\\d{4}))?`, "g");
  for (const m of t.matchAll(within)) {
    if (!free(m)) continue;
    const month = monthIndex(m[1]!);
    const year = m[2] ? Number(m[2]) : yearFor(month, 28, said);
    out.push(utc(year, month + 1, 0));
  }
  return out.filter((d) => !Number.isNaN(d.getTime()));
}

function dateBeforeClose(deal: RiskDeal): RiskFlag[] {
  const out: RiskFlag[] = [];
  for (const c of deal.conversations) {
    for (const s of c.segments) {
      // The rep's own promises are not the buyer's date.
      if (s.speaker?.toLowerCase() === "me" || !DEADLINE_WORDS.test(s.text)) continue;
      const earliest = statedDates(s.text, c.occurredAt).sort(
        (a, b) => a.getTime() - b.getTime(),
      )[0];
      if (!earliest || earliest.getTime() >= startOfUtcDay(deal.closeDate).getTime()) continue;
      out.push({
        rule: "DATE_BEFORE_CLOSE",
        dealId: deal.id,
        title: `${deal.name}: the buyer needs it by ${dayLabel(earliest)}, before the close date`,
        body: `The buyer's date is ${dayLabel(earliest)}; the deal is set to close on ${dayLabel(deal.closeDate)}.`,
        quote: quoteOf(s),
        dedupeKey: keyOf("DATE_BEFORE_CLOSE", deal.id, c.eventId),
      });
      break;
    }
  }
  return out;
}

const startOfUtcDay = (d: Date) => utc(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());

// ---------- The table ----------

export const RISK_RULES: readonly {
  key: RiskKey;
  label: string;
  check: (deal: RiskDeal, now: Date) => RiskFlag[];
}[] = [
  { key: "NO_DECISION_MAKER", label: RISK_LABEL.NO_DECISION_MAKER, check: noDecisionMaker },
  { key: "PRICE_NO_FOLLOW_UP", label: RISK_LABEL.PRICE_NO_FOLLOW_UP, check: priceNoFollowUp },
  { key: "COMPETITOR_NAMED", label: RISK_LABEL.COMPETITOR_NAMED, check: competitorNamed },
  { key: "NEXT_STEP_NO_TASK", label: RISK_LABEL.NEXT_STEP_NO_TASK, check: nextStepNoTask },
  { key: "DATE_BEFORE_CLOSE", label: RISK_LABEL.DATE_BEFORE_CLOSE, check: dateBeforeClose },
];

/** Every flag the rules raise on one deal, in the table's order, one per dedupe key. */
export function riskFlagsFor(deal: RiskDeal, now: Date): RiskFlag[] {
  const seen = new Set<string>();
  return RISK_RULES.flatMap((r) => r.check(deal, now)).filter((f) => {
    if (seen.has(f.dedupeKey)) return false;
    seen.add(f.dedupeKey);
    return true;
  });
}

/**
 * What the job does with the flags it holds for the deals it looked at: create the new ones,
 * remove the open ones that are no longer true, and leave dismissed ones alone (a dismissed
 * flag that is still true is not raised again; its reason is the record).
 */
export function planRiskSync(
  wanted: readonly RiskFlag[],
  stored: readonly { id: string; dedupeKey: string | null; dismissed: boolean }[],
): { create: RiskFlag[]; remove: string[] } {
  const have = new Set(stored.map((s) => s.dedupeKey));
  const want = new Set(wanted.map((w) => w.dedupeKey));
  return {
    create: wanted.filter((w) => !have.has(w.dedupeKey)),
    remove: stored
      .filter((s) => !s.dismissed && (s.dedupeKey === null || !want.has(s.dedupeKey)))
      .map((s) => s.id),
  };
}

// ---------- Flags by rep ----------

export type RepFlags = {
  ownerId: string;
  ownerName: string;
  flags: {
    id: string;
    rule: RiskKey;
    title: string;
    quote: string | null;
    dealId: string;
    dealName: string;
  }[];
};

/** Open flags grouped by the deal's owner, the rep with the most first. */
export function flagsByRep(
  rows: readonly (RepFlags["flags"][number] & { ownerId: string; ownerName: string })[],
): RepFlags[] {
  const groups = new Map<string, RepFlags>();
  for (const { ownerId, ownerName, ...flag } of rows) {
    if (!groups.has(ownerId)) groups.set(ownerId, { ownerId, ownerName, flags: [] });
    groups.get(ownerId)!.flags.push(flag);
  }
  return [...groups.values()].sort(
    (a, b) => b.flags.length - a.flags.length || a.ownerName.localeCompare(b.ownerName),
  );
}
