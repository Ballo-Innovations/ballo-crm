// assistant module - Brutus chat (E5-08).
//
// Pure business logic - no DB access, no I/O. Unit tests: `service.test.ts`.
// Works out what a question asks and words the answer from facts the queries already loaded.
// Every number in a reply comes from those facts, never from a model (ADR-002).

import type { Grade } from "@prisma/client";

import type { StageKey } from "@/modules/pipeline/types";

import { DEFAULT_CURRENCY, formatMoney } from "@/lib/money";
import { findTerm, GLOSSARY, type TermKey } from "@/modules/glossary/terms";

import type { AnswerLink, ChatAnswer, Intent, PageContext, SmallTalk } from "./types";

const GRADE_NAME: Record<Grade, string> = {
  PLATINUM: "Platinum",
  GOLD: "Gold",
  SILVER: "Silver",
  BRONZE: "Bronze",
};

export const gradeName = (g: Grade) => GRADE_NAME[g];

/** Lower case, punctuation to spaces, single spaces: what names are compared on. */
export function normalise(text: string): string {
  return text
    .toLowerCase()
    .replace(/[’']s\b/g, "")
    .replace(/[’']/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const has = (q: string, pattern: RegExp) => pattern.test(q);

const GREETING = /^(hi|hello|hey|hiya|good (morning|afternoon|evening))( brutus| there)?$/;
/** Small talk, whole message only, so "thanks, and which deals close soon?" is still a question. */
const SMALL_TALK: readonly [SmallTalk, RegExp][] = [
  [
    "howareyou",
    /^(how are (you|things)( doing)?|how s it going|how is it going|whats up|sup|you ok|you there|are you there)( brutus)?$/,
  ],
  ["thanks", /^(thanks|thank you|thx|cheers|great thanks|thanks a lot)( brutus)?$/],
  [
    "who",
    /^(who are you|what are you|whats your name|what is your name|are you (a bot|ai|human))( brutus)?$/,
  ],
  ["bye", /^(bye|goodbye|see you|later|good night)( brutus)?$/],
  ["ack", /^(ok|okay|k|cool|nice|great|got it|alright|sure|perfect|awesome|good)( brutus)?$/],
];
/** "Who should I contact today?", "any campaign ideas?": the people and campaigns to act on. */
const CONTACT =
  /\b(who (should|do|can) (i|we) (contact|message|call|email|reach|follow up)|who to (contact|call|message)|campaigns?|reach out|follow ?ups? (today|to do)|message ideas)\b/;
const RENEWALS = /\b(renew\w*|contracts?|expir\w*|ending|end soon|lapse\w*)\b/;
const FOCUS =
  /\b(attention|focus|priorit\w*|work on|first|urgent|today|this week|at risk|stuck|clos(e|es|ing))\b/;
const SCORE =
  /\b(why|grade[ds]?|scor\w*|bronze|silver|gold|platinum|explain|improve|raise|lift|boost)\b/;
const STAGES = /\b(summar\w*|stages?|pipeline|overview|how many|total|forecast)\b/;
const ACCOUNT = /\b(account|customer|client|tell me about)\b/;
/** "How is X?" is about an account only when X turns out to be one; the queries decide. */
const SOFT_ACCOUNT = /\b(how is|how are|hows)\b/;
/** "What is ARR?", "what does tier mean", "define weighted": a definition, not a lookup. */
const DEFINE =
  /^(what (is|s|are|does)|whats|define|meaning of|explain the term|what do you mean by)\b|\bmean(s|ing)?\b/;
const HELP =
  /\b(help|what can (you|i|we)|what (do|does) (you|brutus)|how do (you|i) (work|use)|what are you for)\b/;

/**
 * What the question is about. Specific asks win over general ones: "why is this deal Bronze"
 * is a score question even though it mentions a deal; "summarise this stage" is a pipeline
 * summary unless an account is open, where it is about that account.
 */
export function detectIntent(question: string, ctx: PageContext): Intent {
  const q = normalise(question);
  if (!q || GREETING.test(q)) return { kind: "greeting" };
  const talk = SMALL_TALK.find(([, re]) => re.test(q));
  if (talk) return { kind: "smalltalk", topic: talk[0] };
  if (has(q, DEFINE)) {
    const term = findTerm(q);
    if (term) return { kind: "define", term };
  }
  if (has(q, HELP)) return { kind: "help" };
  if (has(q, CONTACT)) return { kind: "contact" };
  if (has(q, RENEWALS)) return { kind: "renewals" };
  if (has(q, SCORE)) return { kind: "score" };
  if (has(q, FOCUS)) return { kind: "focus" };
  const onAccount = ctx.path.startsWith("/accounts") && ctx.openId !== null;
  if (has(q, STAGES)) {
    if (onAccount && !/\b(stages?|pipeline)\b/.test(q)) return { kind: "account", soft: false };
    return { kind: "stages" };
  }
  if (has(q, ACCOUNT)) return { kind: "account", soft: false };
  if (has(q, SOFT_ACCOUNT)) return { kind: "account", soft: true };
  return { kind: "unknown" };
}

/**
 * The records the question names, best match first: a name counts when the whole of it, as
 * words, is in the question. Longer names win, so "Copperbelt Energy" beats "Copperbelt".
 */
export function findNamed<T extends { name: string }>(question: string, items: readonly T[]): T[] {
  const q = ` ${normalise(question)} `;
  return items
    .map((item) => ({ item, key: normalise(item.name) }))
    .filter(({ key }) => key.length >= 3 && q.includes(` ${key} `))
    .sort((a, b) => b.key.length - a.key.length)
    .map(({ item }) => item);
}

/** The open stage the question names, by the organisation's own label or the stage key. */
export function mentionedStage(
  question: string,
  labels: Partial<Record<StageKey, string>>,
): StageKey | null {
  const q = ` ${normalise(question)} `;
  for (const [stage, label] of Object.entries(labels) as [StageKey, string][]) {
    const names = [normalise(label), normalise(stage)];
    if (names.some((n) => n && q.includes(` ${n} `))) return stage;
  }
  return null;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export const dealHref = (id: string, tab?: "score") =>
  `/pipeline?open=${encodeURIComponent(id)}${tab ? `&tab=${tab}` : ""}`;
export const accountHref = (id: string) => `/accounts?open=${encodeURIComponent(id)}`;
export const contractHref = (id: string) => `/contracts?open=${encodeURIComponent(id)}`;

const SUGGESTIONS = [
  "Which deals need attention?",
  "Summarise my pipeline",
  "Which contracts are up for renewal?",
];

// ---------- Greeting and help ----------

export function greetingAnswer(firstName: string): ChatAnswer {
  return {
    text: `Hi ${firstName}. Ask me which deals need attention, why a deal has its grade, how your pipeline stands, or which contracts are up for renewal.`,
    links: [],
    followUps: SUGGESTIONS,
  };
}

/** A plain definition from the glossary, the same words as the tooltips. */
export function defineAnswer(term: TermKey): ChatAnswer {
  const g = GLOSSARY[term];
  const name = g.name === g.term ? g.term : `${g.term} (${g.name})`;
  return { text: `${name}: ${g.definition}`, links: [], followUps: SUGGESTIONS };
}

export function helpAnswer(): ChatAnswer {
  return {
    text: "I look things up in your records: deals to work first, why a deal has its grade, your pipeline, an account, and upcoming renewals. Pick one below or name a deal.",
    links: [],
    followUps: SUGGESTIONS,
  };
}

const SMALL_TALK_REPLY: Record<SmallTalk, string> = {
  howareyou: "All good, thanks for asking. What would you like to look at?",
  thanks: "You're welcome. Anything else?",
  who: "I'm Brutus, the assistant in BalloCRM. I look up your deals, scores, pipeline, accounts and renewals.",
  ack: "Anything else I can look up?",
  bye: "Bye for now. I'm here when you need me.",
};

export function smallTalkAnswer(topic: SmallTalk): ChatAnswer {
  return {
    text: SMALL_TALK_REPLY[topic],
    links: [],
    followUps: SUGGESTIONS,
  };
}

/** A question about something the records do not hold (the weather, a joke, the news). */
export function unknownAnswer(): ChatAnswer {
  return {
    text: "That's outside what I can see: I only know what is in BalloCRM. Try one of these, or name a deal or an account.",
    links: [],
    followUps: SUGGESTIONS,
  };
}

// ---------- Focus List ----------

export type FocusFact = {
  id: string;
  name: string;
  account: string;
  grade: Grade;
  score: number;
  reason: string;
};

export function focusAnswer(items: readonly FocusFact[]): ChatAnswer {
  if (items.length === 0) {
    return {
      text: "Nothing needs attention right now: there are no open deals on your Focus List.",
      links: [],
      followUps: ["Summarise my pipeline"],
    };
  }
  const shown = items.slice(0, 5);
  const top = shown[0]!;
  return {
    text:
      shown.length === 1
        ? "Start with this deal, the top of your Focus List:"
        : `Start with these ${shown.length} deals, ranked by weighted value and urgency:`,
    links: shown.map((d) => ({
      label: d.name,
      detail: `${d.account}, ${gradeName(d.grade)} ${d.score}. ${d.reason}`,
      href: dealHref(d.id),
    })),
    followUps: [`Why is ${top.name} ${gradeName(top.grade)}?`, "Summarise my pipeline"],
  };
}

// ---------- Score explanation ----------

export type ScoreFacts = {
  id: string;
  name: string;
  grade: Grade;
  score: number;
  stage: string;
  start: number;
  worst: string | null;
  others: number;
  gradeNote: string;
  actions: readonly { label: string; gain: number }[];
};

export function scoreAnswer(f: ScoreFacts): ChatAnswer {
  const loses = f.worst
    ? ` It loses most on ${f.worst}${f.others > 0 ? ` and ${plural(f.others, "other factor")}` : ""}.`
    : " Nothing is holding it back.";
  const note = f.gradeNote === "Top grade" ? "It is at the top grade." : `${f.gradeNote}.`;
  const actions = f.actions.length
    ? ` To raise it: ${f.actions
        .map((a) => (a.gain > 0 ? `${lowerFirst(a.label)} (+${a.gain})` : lowerFirst(a.label)))
        .join("; ")}.`
    : "";
  return {
    text: `${f.name} is ${gradeName(f.grade)} at ${f.score} out of 100. It is in ${f.stage}, which starts it at ${f.start}.${loses} ${note}${actions}`,
    links: [{ label: f.name, detail: "Open the Score tab", href: dealHref(f.id, "score") }],
    followUps: ["Which deals need attention?"],
  };
}

const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

export type DealChoice = { id: string; name: string; grade: Grade; score: number };

/** An account named, more than one deal on it: ask which. */
export function whichDealAnswer(account: string, deals: readonly DealChoice[]): ChatAnswer {
  return {
    text: `${account} has ${plural(deals.length, "open deal")}. Which one do you mean?`,
    links: deals.slice(0, 5).map((d) => ({
      label: d.name,
      detail: `${gradeName(d.grade)} ${d.score}`,
      href: dealHref(d.id, "score"),
    })),
    followUps: deals.slice(0, 2).map((d) => `Why is ${d.name} ${gradeName(d.grade)}?`),
  };
}

export function noDealAnswer(): ChatAnswer {
  return {
    text: "Which deal do you mean? Name it as it shows on the Pipeline, or open the deal and ask again.",
    links: [],
    followUps: ["Which deals need attention?"],
  };
}

// ---------- Pipeline by stage ----------

export type StageFact = {
  stage: StageKey;
  label: string;
  count: number;
  /** Minor units of the organisation's currency. */
  amount: number;
  /** Minor units of the organisation's currency. */
  weighted: number;
};

export type DealFact = { id: string; name: string; account: string; amount: number };

/** Compact money in the organisation's currency (E12-16). */
const compact = (currency: string, minor: number) =>
  formatMoney(minor, currency, { compact: true });

export function stagesAnswer(
  rows: readonly StageFact[],
  top: readonly DealFact[],
  only: StageKey | null,
  currency: string = DEFAULT_CURRENCY,
): ChatAnswer {
  const links: AnswerLink[] = top.slice(0, 3).map((d) => ({
    label: d.name,
    detail: `${d.account}, ${compact(currency, d.amount)}`,
    href: dealHref(d.id),
  }));
  if (only) {
    const r = rows.find((x) => x.stage === only);
    if (!r || r.count === 0) {
      return {
        text: `There are no open deals in ${r?.label ?? "that stage"}.`,
        links: [],
        followUps: ["Summarise my pipeline"],
      };
    }
    return {
      text: `${r.label} has ${plural(r.count, "open deal")} worth ${compact(currency, r.amount)}, ${compact(currency, r.weighted)} weighted.${links.length ? " The biggest:" : ""}`,
      links,
      followUps: ["Which deals need attention?", "Summarise my pipeline"],
    };
  }
  const count = rows.reduce((s, r) => s + r.count, 0);
  if (count === 0) {
    return {
      text: "There are no open deals in your pipeline yet.",
      links: [],
      followUps: ["Which contracts are up for renewal?"],
    };
  }
  const amount = rows.reduce((s, r) => s + r.amount, 0);
  const weighted = rows.reduce((s, r) => s + r.weighted, 0);
  const lines = rows
    .filter((r) => r.count > 0)
    .map((r) => `${r.label}: ${plural(r.count, "deal")}, ${compact(currency, r.amount)}`);
  return {
    text: [
      `You have ${plural(count, "open deal")} worth ${compact(currency, amount)}, ${compact(currency, weighted)} weighted.`,
      ...lines,
      ...(links.length ? ["The biggest:"] : []),
    ].join("\n"),
    links,
    followUps: ["Which deals need attention?"],
  };
}

// ---------- Account at a glance ----------

export type AccountFacts = {
  id: string;
  name: string;
  sector: string;
  city: string | null;
  owner: string;
  arr: number;
  pipeline: number;
  weightedPipeline: number;
  openDeals: number;
  engagementScore: number;
  /** 0 to 1 */
  healthScore: number;
};

export function accountAnswer(
  a: AccountFacts,
  deals: readonly DealChoice[],
  currency: string = DEFAULT_CURRENCY,
): ChatAnswer {
  const where = a.city ? `${a.sector}, ${a.city}` : a.sector;
  const pipeline =
    a.openDeals > 0
      ? `${plural(a.openDeals, "open deal")} worth ${compact(currency, a.pipeline)} (${compact(currency, a.weightedPipeline)} weighted)`
      : "no open deals";
  return {
    text: `${a.name} (${where}) is owned by ${a.owner}. It brings in ${compact(currency, a.arr)} a year and has ${pipeline}. Engagement is ${a.engagementScore} out of 100 and health ${Math.round(a.healthScore * 100)}%.`,
    links: [
      { label: a.name, detail: "Open Account 360", href: accountHref(a.id) },
      ...deals.slice(0, 3).map((d) => ({
        label: d.name,
        detail: `${gradeName(d.grade)} ${d.score}`,
        href: dealHref(d.id),
      })),
    ],
    followUps: deals[0]
      ? [`Why is ${deals[0].name} ${gradeName(deals[0].grade)}?`]
      : ["Which deals need attention?"],
  };
}

export function noAccountAnswer(): ChatAnswer {
  return {
    text: "Which account do you mean? Name it as it shows on Accounts, or open the account and ask again.",
    links: [],
    followUps: SUGGESTIONS.slice(0, 2),
  };
}

// ---------- Renewals ----------

export type RenewalFact = {
  id: string;
  title: string;
  accountName: string;
  days: number;
  /** Minor units of the organisation's currency, a year. */
  annualValue: number;
};

export function renewalsAnswer(
  rows: readonly RenewalFact[],
  currency: string = DEFAULT_CURRENCY,
): ChatAnswer {
  if (rows.length === 0) {
    return {
      text: "No signed contracts end in the next 90 days.",
      links: [],
      followUps: ["Which deals need attention?"],
    };
  }
  const total = rows.reduce((s, r) => s + r.annualValue, 0);
  return {
    text: `${plural(rows.length, "contract")} ${rows.length === 1 ? "ends" : "end"} in the next 90 days, worth ${compact(currency, total)} a year. Soonest first:`,
    links: rows.slice(0, 5).map((r) => ({
      label: r.title,
      detail: `${r.accountName}, ${r.days === 0 ? "ends today" : `ends in ${plural(r.days, "day")}`}, ${compact(currency, r.annualValue)} a year`,
      href: contractHref(r.id),
    })),
    followUps: ["Which deals need attention?"],
  };
}

export function noAccessAnswer(): ChatAnswer {
  return {
    text: "Your role cannot see deals or accounts, so I have nothing to answer from. Ask an admin if you need access.",
    links: [],
    followUps: [],
  };
}
