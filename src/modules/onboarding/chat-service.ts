// onboarding module - the "Just talk" setup chat (option J): Brutus asks three things (what you
// do, who you serve, your website), and the admin can change any of it at any time in plain
// words. Pure: the state, the deterministic reading of what was typed, the reducer and the
// conversion to what `completeOnboarding` saves. No I/O; the actions add Brutus and the web.

import { z } from "zod";

import { primaryNav } from "@/lib/site";
import { localiseNav } from "@/modules/industry/nav";
import { PACKS } from "@/modules/industry/packs";
import { isPackKey, packFor, resolveVocabulary } from "@/modules/industry/service";
import type { VocabularyOverrides } from "@/modules/industry/types";
import { LOST_STAGE, MAX_STAGE_NAME, WON_STAGE } from "@/modules/pipeline/types";

import { MAX_SETUP_PRODUCTS, type OnboardingInput } from "./types";

export const CHAT_VERSION = 1;
/** A board in the chat holds 2 to 8 open stages. */
export const CHAT_MIN_STAGES = 2;
export const CHAT_MAX_STAGES = 8;
export const MAX_GROUPS = 12;
const MAX_NAME = MAX_STAGE_NAME;
const MAX_HISTORY = 20;
const MAX_MESSAGES = 40;
/** Longest message the chat reads; longer input is cut here. */
export const MAX_TURN_TEXT = 500;

export type ChatStep = 0 | 1 | 2 | 3;
export type Pending = "kind" | "rename" | "add" | "remove" | "group" | "offer";
/** The menu words the admin can rename, by the noun they come from. */
export type MenuNoun = "pipeline" | "lead" | "account" | "contract" | "product" | "sector";
const MENU_NOUN: Record<MenuNoun, "one" | "many"> = {
  pipeline: "one",
  lead: "many",
  account: "many",
  contract: "many",
  product: "many",
  sector: "many",
};

/** What the preview on the left is built from; undo restores one of these. */
export type ChatCore = {
  step: ChatStep;
  pack: string | null;
  stages: string[];
  won: string;
  lost: string;
  /** Menu words the admin renamed. */
  menu: Partial<Record<MenuNoun, string>>;
  groups: string[];
  groupsShown: boolean;
  products: string[];
  productsShown: boolean;
  site: string;
};

/** One line from Brutus: what it did, a short summary, and the next question. `**x**` is bold. */
export type ChatMessage =
  { who: "u"; text: string } | { who: "b"; text: string; sum?: string; ask?: string };

/** A pill: an answer to the question, a change ("Or change:"), or a start for the input. */
/**
 * answer: sends at once. pick: one of several to choose together (the chat sends them as one
 * comma list). adjust: a change to the draft. fill: puts text in the box to finish.
 */
export type Suggestion = {
  label: string;
  say: string;
  kind: "answer" | "pick" | "adjust" | "fill";
};

export type ChatState = ChatCore & {
  v: number;
  desc: string;
  pending: Pending | null;
  messages: ChatMessage[];
  suggestions: Suggestion[];
  history: ChatCore[];
};

/** What the admin meant, read by the rules below or by Brutus. */
export type Intent =
  | { type: "setKind"; pack: string }
  | { type: "unknownKind" }
  | { type: "rename"; from: string; to: string }
  | { type: "addStage"; name: string; after?: string; before?: string }
  | { type: "remove"; name: string }
  | { type: "setGroups"; groups: string[] }
  | { type: "skipGroups" }
  | { type: "keepGroups" }
  | { type: "replaceGroups" }
  | { type: "setProducts"; products: string[] }
  | { type: "setWebsite"; url: string }
  | { type: "noWebsite" }
  | { type: "undo" }
  | { type: "startOver" }
  | { type: "ask"; topic: Pending }
  | { type: "unclear"; question?: string };

/** What the action found on the website: product names, or null when it could not read it. */
export type TurnContext = { company: string; firstName: string; siteProducts?: string[] | null };

// ---------------------------------------------------------------- packs as the chat sees them

/** How Brutus names each kind in a sentence. */
const KIND_WORD: Record<string, string> = {
  b2b: "a business",
  church: "a church",
  school: "a school or college",
  ngo: "an NGO or charity",
  clinic: "a clinic",
  "real-estate": "a real estate business",
  services: "a professional services firm",
  custom: "your own setup",
};

/** Typical things each kind offers, used when there is no website to read. */
export const TEMPLATE_PRODUCTS: Record<string, readonly string[]> = {
  b2b: ["Managed services", "Support plans", "Consulting"],
  church: ["Youth ministry", "Marriage course", "Children's church"],
  school: ["Degree programmes", "Diplomas", "Short courses"],
  ngo: ["Community programmes", "Training", "Research"],
  clinic: ["Consultations", "Dental care", "Maternity care"],
  "real-estate": ["Residential sales", "Lettings", "Property management"],
  services: ["Advisory", "Audit and assurance", "Training"],
  custom: ["Main service", "Packages", "Add-ons"],
};

/**
 * The kind a description names, or null when it names none (the chat then asks). Unlike
 * `matchPack`, nothing defaults to B2B here: a wrong guess would rename the whole menu.
 */
const KIND_RULES: readonly [string, RegExp][] = [
  ["church", /church|ministr|faith|worship|congregation|parish|mosque|fellowship|diocese/i],
  ["school", /school|college|universit|student|academ|pupil|nursery|kindergarten|tuition/i],
  [
    "clinic",
    /clinic|health|hospital|patient|dental|medical|pharmac|doctor|surgery|maternity|midwi|nurs(e|ing)|physio/i,
  ],
  ["ngo", /\bngo\b|charit|non-?profit|foundation|donor|\bgrants?\b|humanitarian/i],
  ["real-estate", /real estate|propert(y|ies)|realtor|letting|estate agen|landlord|rental/i],
  ["services", /consult|law firm|lawyer|legal|accountan|auditor|agency|advis(or|ory)/i],
  [
    "b2b",
    /business|company|\bsell|b2b|\bfirm\b|startup|\bshop\b|trade|trading|supplier|software|telecom|wholesale|saas|manufactur|distribut|logistic|\bit\b/i,
  ],
  ["custom", /something else|none of (these|those|them)|\bother\b|different/i],
];

export function kindFrom(text: string): string | null {
  for (const [key, rule] of KIND_RULES) if (rule.test(text)) return key;
  const hay = ` ${text.toLowerCase()} `;
  const byKeyword = PACKS.find((p) => p.keywords.some((k) => hay.includes(k)));
  return byKeyword?.key ?? null;
}

export function kindWord(pack: string | null): string {
  return (pack && KIND_WORD[pack]) || "a business";
}

const KIND_CHIPS: Suggestion[] = [
  { label: "We're a school or college", say: "We're a school or college", kind: "answer" },
  { label: "We're a church", say: "We're a church", kind: "answer" },
  { label: "We're a business", say: "We're a business", kind: "answer" },
  { label: "We're a clinic", say: "We're a clinic", kind: "answer" },
  { label: "We're an NGO", say: "We're an NGO", kind: "answer" },
  { label: "Something else", say: "Something else", kind: "answer" },
];

// ---------------------------------------------------------------- small text helpers

/** A list in words: "a, b and c". */
export function listWords(items: readonly string[]): string {
  if (items.length < 2) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}
const bold = (items: readonly string[]) => listWords(items.map((x) => `**${x}**`));
const cap = (x: string) => x.charAt(0).toUpperCase() + x.slice(1);

/** A name as typed, made safe to show and save: no quotes, markup or stray punctuation. */
export function cleanName(raw: string): string {
  return raw
    .replace(/[*_`<>{}[\]|\\]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^["'“‘]+|["'”’.!?,;:]+$/g, "")
    .trim()
    .slice(0, MAX_NAME)
    .trim();
}

/** A menu word as the vocabulary allows it: letters, digits, spaces, & ' / or -. */
function menuWord(raw: string): string {
  return raw
    .replace(/[^\p{L}\p{N} &'/-]/gu, "")
    .replace(/^[^\p{L}\p{N}]+/u, "")
    .trim()
    .slice(0, 40)
    .trim();
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

function singular(word: string): string {
  if (/ies$/i.test(word)) return word.replace(/ies$/i, "y");
  if (/(ss|us)$/i.test(word)) return word;
  return word.replace(/s$/i, "");
}

// ---------------------------------------------------------------- state

function emptyCore(): ChatCore {
  return {
    step: 0,
    pack: null,
    stages: [],
    won: "",
    lost: "",
    menu: {},
    groups: [],
    groupsShown: false,
    products: [],
    productsShown: false,
    site: "",
  };
}

/** A new conversation: Brutus says hello and asks the first question. */
export function initialChat(ctx: Pick<TurnContext, "company" | "firstName">): ChatState {
  const hello = ctx.firstName ? `Hi ${ctx.firstName}. ` : "Hi. ";
  return {
    v: CHAT_VERSION,
    ...emptyCore(),
    desc: "",
    pending: null,
    messages: [
      {
        who: "b",
        text: `${hello}I'm Brutus. Tell me what ${ctx.company} does and who it serves, and I'll build your workspace while we talk.`,
      },
    ],
    suggestions: KIND_CHIPS,
    history: [],
  };
}

const coreSchema = z.object({
  step: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]),
  pack: z.string().nullable(),
  stages: z.array(z.string()),
  won: z.string(),
  lost: z.string(),
  menu: z
    .partialRecord(
      z.enum(["pipeline", "lead", "account", "contract", "product", "sector"]),
      z.string(),
    )
    .default({}),
  groups: z.array(z.string()),
  groupsShown: z.boolean(),
  products: z.array(z.string()),
  productsShown: z.boolean(),
  site: z.string(),
});
const chatStateSchema = coreSchema.extend({
  v: z.literal(CHAT_VERSION),
  desc: z.string(),
  pending: z.enum(["kind", "rename", "add", "remove", "group", "offer"]).nullable(),
  messages: z.array(
    z.union([
      z.object({ who: z.literal("u"), text: z.string() }),
      z.object({
        who: z.literal("b"),
        text: z.string(),
        sum: z.string().optional(),
        ask: z.string().optional(),
      }),
    ]),
  ),
  suggestions: z.array(
    z.object({
      label: z.string(),
      say: z.string(),
      kind: z.enum(["answer", "pick", "adjust", "fill"]),
    }),
  ),
  history: z.array(coreSchema),
});

/** A saved conversation (Organisation.onboardingDraft), or null when there is none or it is old. */
export function readChat(raw: unknown): ChatState | null {
  const parsed = chatStateSchema.safeParse(raw);
  if (!parsed.success) return null;
  const s = parsed.data as ChatState;
  if (s.pack !== null && !isPackKey(s.pack)) return null;
  return s;
}

function coreOf(s: ChatState): ChatCore {
  return {
    step: s.step,
    pack: s.pack,
    stages: [...s.stages],
    won: s.won,
    lost: s.lost,
    menu: { ...s.menu },
    groups: [...s.groups],
    groupsShown: s.groupsShown,
    products: [...s.products],
    productsShown: s.productsShown,
    site: s.site,
  };
}

function snap(s: ChatState): ChatState {
  return { ...s, history: [...s.history, coreOf(s)].slice(-MAX_HISTORY) };
}

// ---------------------------------------------------------------- what the preview shows

export type PreviewNavItem = { href: string; base: string; now: string | null };
export type Preview = {
  ready: boolean;
  nav: PreviewNavItem[];
  pipeline: string;
  dealMany: string;
  dealOne: string;
  leadMany: string;
  sectorMany: string;
  productMany: string;
  kpis: string[];
  stages: string[];
  won: string;
  groups: string[] | null;
  products: string[] | null;
};

export function vocabularyOf(s: Pick<ChatCore, "pack" | "menu">): VocabularyOverrides {
  const nouns: NonNullable<VocabularyOverrides["nouns"]> = {};
  for (const [key, value] of Object.entries(s.menu) as [MenuNoun, string][]) {
    if (!value) continue;
    nouns[key] =
      MENU_NOUN[key] === "one"
        ? { one: value, many: `${value}s` }
        : { one: singular(value), many: value };
  }
  return Object.keys(nouns).length ? { nouns } : {};
}

export function previewOf(s: ChatCore): Preview {
  const pack = packFor(s.pack ?? "b2b");
  const v = resolveVocabulary(pack.key, vocabularyOf(s));
  const now = s.pack ? localiseNav(primaryNav, v, pack.disabledFeatures) : primaryNav;
  const nav = primaryNav.map((item) => ({
    href: item.href,
    base: item.title,
    now: now.find((n) => n.href === item.href)?.title ?? null,
  }));
  return {
    ready: s.pack !== null,
    nav,
    pipeline: v.nouns.pipeline.one,
    dealMany: v.nouns.deal.many,
    dealOne: v.nouns.deal.one,
    leadMany: v.nouns.lead.many,
    // A kind that calls both its groups and its offer the same word (a clinic's "Services")
    // would read twice in one line; the groups are then just "Groups".
    sectorMany: same(v.nouns.sector.many, v.nouns.product.many) ? "Groups" : v.nouns.sector.many,
    productMany: v.nouns.product.many,
    kpis: [
      `New ${v.nouns.lead.many.toLowerCase()}`,
      `Open ${v.nouns.deal.many.toLowerCase()}`,
      s.won,
    ],
    stages: s.stages,
    won: s.won,
    groups: s.groupsShown ? s.groups : null,
    products: s.productsShown ? s.products : null,
  };
}

/** "1 section", "3 sections". */
function count(n: number, many: string): string {
  return `${n} ${(n === 1 ? singular(many) : many).toLowerCase()}`;
}

/** The grey line under a reply: short on purpose, the preview shows the detail. */
export function summaryLine(s: ChatCore): string {
  const p = previewOf(s);
  const renamed = p.nav.some((n) => n.now !== null && n.now !== n.base);
  const parts = [`${s.stages.length + 1} stages`];
  if (renamed) parts.unshift("Menu in your words");
  if (s.groupsShown) parts.push(count(s.groups.length, p.sectorMany));
  if (s.productsShown) parts.push(count(s.products.length, p.productMany));
  return `${parts.join(", ")}.`;
}

// ---------------------------------------------------------------- questions and pills

const adjust = (label: string, say: string): Suggestion => ({ label, say, kind: "adjust" });
const answer = (x: string): Suggestion => ({ label: x, say: x, kind: "answer" });
const pick = (x: string): Suggestion => ({ label: x, say: x, kind: "pick" });

function nextQuestion(s: ChatState): { ask: string; suggestions: Suggestion[] } {
  const p = previewOf(s);
  if (s.step === 1) {
    return {
      ask: "Who do you mostly work with? Tap any, or type your own.",
      suggestions: [
        ...packFor(s.pack)
          .sectors.filter((x) => !s.groups.includes(x))
          .slice(0, 6)
          .map(pick),
        adjust("Rename stage", "Rename a stage"),
        adjust("Add stage", "Add a stage"),
        adjust("Remove stage", "Remove a stage"),
        adjust("Organisation type", "We're a different kind"),
      ],
    };
  }
  if (s.step === 2) {
    return {
      ask: `Last one: do you have a website? I'll read it to add your ${p.productMany.toLowerCase()}.`,
      suggestions: [
        answer("We don't have one"),
        adjust("Add another", "Add another group"),
        adjust("Remove one", "Remove one"),
        adjust("Rename stage", "Rename a stage"),
      ],
    };
  }
  return {
    ask: "That's everything. Want to change anything, or shall we go in?",
    suggestions: [
      adjust("Rename stage", "Rename a stage"),
      adjust("Add stage", "Add a stage"),
      adjust(`Change ${p.sectorMany.toLowerCase()}`, "Change a group"),
      adjust(`Change ${p.productMany.toLowerCase()}`, "Change what we offer"),
      adjust("Undo", "Undo"),
    ],
  };
}

function say(s: ChatState, text: string, opts: { sum?: boolean; ask?: boolean } = {}): ChatState {
  const n = nextQuestion(s);
  const msg: ChatMessage = {
    who: "b",
    text,
    ...(opts.sum ? { sum: summaryLine(s) } : {}),
    ...(opts.ask === false ? {} : { ask: n.ask }),
  };
  return {
    ...s,
    messages: [...s.messages, msg].slice(-MAX_MESSAGES),
    suggestions: opts.ask === false ? s.suggestions : n.suggestions,
  };
}

/** Brutus asks something and waits for the answer (`pending`). */
function askFor(s: ChatState, pending: Pending | null, text: string, pills: Suggestion[]) {
  return {
    ...s,
    pending,
    messages: [...s.messages, { who: "b" as const, text }].slice(-MAX_MESSAGES),
    suggestions: pills,
  };
}

// ---------------------------------------------------------------- reading what was typed

const RENAME =
  /^(?:please\s+|can you\s+|could you\s+)?(?:rename|call|change)\s+(.+?)\s+(?:to|as|into)\s+(.+)$/i;
const ARROW = /^(.+?)\s+(?:to|as|=|->|→)\s+(.+)$/i;
const ADD_STAGE =
  /^(?:please\s+)?add\s+(?:a\s+|another\s+)?(?:new\s+)?stage(?:\s+called|\s+named)?\s+(.+?)(?:\s+(after|before)\s+(.+))?$/i;
const ADD_STAGE_ALT = /^(?:please\s+)?add\s+(.+?)\s+(after|before)\s+(.+)$/i;
const REMOVE =
  /^(?:please\s+)?(?:remove|delete|drop|take out|get rid of|take away)\s+(?:the\s+)?(?:stage\s+|group\s+)?(.+)$/i;
const NO_SITE =
  /^(no|nope|none|skip|we don'?t|we do not|not yet|n\/a|don'?t have|no website|no site|we have none)/i;
const DOMAIN = /\b((?:https?:\/\/)?(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,})(\/\S*)?/i;

/** A web address in what was typed, or null. */
export function websiteFrom(text: string): string | null {
  const m = text.match(DOMAIN);
  if (!m) return null;
  const host = m[1]!.replace(/^https?:\/\//i, "").toLowerCase();
  if (/@/.test(text.slice(Math.max(0, (m.index ?? 0) - 1), m.index ?? 0))) return null;
  return `https://${host}${m[2] ?? ""}`.replace(/[.,)]+$/, "");
}

function splitList(text: string): string[] {
  return text
    .split(/,|;|\n|&|\band\b|\bplus\b/i)
    .map(cleanName)
    .filter((x) => x.length > 0 && x.length < MAX_NAME)
    .map(cap);
}

/**
 * The rules' reading of a message: always an intent, `unclear` when the rules cannot tell.
 * Brutus is asked only about `unclear` ones (see actions).
 */
export function parseIntent(raw: string, s: ChatState): Intent {
  const t = raw.trim().slice(0, MAX_TURN_TEXT);
  const lc = t.toLowerCase().replace(/[.!]+$/, "");
  if (!t) return { type: "unclear" };

  if (/^(undo|undo last change|undo that|go back|revert|take that back)$/.test(lc))
    return { type: "undo" };
  if (/\b(start (over|again)|from scratch|reset everything)\b/.test(lc))
    return { type: "startOver" };

  // Before the kind is known, a change to stages cannot apply: ask for the kind again rather
  // than read a kind out of the stage names ("Consultation" is not a consultancy).
  if (s.step === 0 && (RENAME.test(t) || ADD_STAGE.test(t) || REMOVE.test(t)))
    return { type: "unknownKind" };
  // An address while it asks who you serve is the website, not a group.
  if (s.step === 1 && !s.pending && websiteFrom(t) && !/,/.test(t)) {
    return { type: "setWebsite", url: websiteFrom(t)! };
  }

  // Clear commands first, so a pending question never traps the conversation.
  // The "Or change:" pills.
  if (lc === "rename a stage") return { type: "ask", topic: "rename" };
  if (lc === "add a stage") return { type: "ask", topic: "add" };
  if (lc === "remove a stage" || lc === "remove one") return { type: "ask", topic: "remove" };
  if (/different kind|change (the )?(organisation|organization) type/.test(lc))
    return { type: "ask", topic: "kind" };
  if (lc === "add another group" || lc === "change a group") return { type: "ask", topic: "group" };
  if (lc === "change what we offer") return { type: "ask", topic: "offer" };

  if (s.step > 0) {
    const k = kindFrom(t);
    if (
      k &&
      k !== s.pack &&
      k !== "custom" &&
      /(actually|we'?re|we are|not a|switch|change|i meant|sorry|instead|^a\s)/i.test(lc)
    )
      return { type: "setKind", pack: k };
    let m = t.match(RENAME);
    if (m) return { type: "rename", from: m[1]!, to: m[2]! };
    m = t.match(ADD_STAGE);
    if (m) return addIntent(m[1]!, m[2], m[3]);
    m = t.match(ADD_STAGE_ALT);
    if (
      m &&
      s.stages.some(
        (x) =>
          same(x, cleanName(m![3]!)) || x.toLowerCase().includes(cleanName(m![3]!).toLowerCase()),
      )
    )
      return addIntent(m[1]!, m[2], m[3]);
    m = t.match(REMOVE);
    if (m) return { type: "remove", name: m[1]! };
    if (s.step >= 2 && (m = t.match(/^(?:please\s+)?add\s+(.+)$/i))) {
      const groups = splitList(m[1]!);
      if (groups.length) return { type: "setGroups", groups };
    }
  }

  if (s.pending) {
    const p = s.pending;
    if (p === "kind") {
      const k = kindFrom(t);
      return k ? { type: "setKind", pack: k } : { type: "unknownKind" };
    }
    if (p === "rename") {
      const m = t.match(RENAME) ?? t.match(ARROW);
      if (m) return { type: "rename", from: m[1]!, to: m[2]! };
      return { type: "unclear", question: "rename" };
    }
    if (p === "add") {
      const m = t.match(ADD_STAGE) ?? t.match(/^(.+?)(?:\s+(after|before)\s+(.+))?$/i);
      if (m) return addIntent(m[1]!, m[2], m[3]);
    }
    if (p === "remove") {
      const m = t.match(REMOVE);
      return { type: "remove", name: m ? m[1]! : t };
    }
    if (p === "group") {
      if (/^keep/i.test(lc)) return { type: "keepGroups" };
      if (/new suggestions|replace|use the new|swap/i.test(lc)) return { type: "replaceGroups" };
      const m = t.match(REMOVE);
      if (m) return { type: "remove", name: m[1]! };
      const groups = splitList(t.replace(/^add\s+/i, ""));
      return groups.length ? { type: "setGroups", groups } : { type: "unclear", question: "group" };
    }
    if (p === "offer") {
      const items = splitList(t);
      return items.length ? { type: "setProducts", products: items } : { type: "unclear" };
    }
  }

  if (s.step === 0) {
    const k = kindFrom(t);
    return k ? { type: "setKind", pack: k } : { type: "unknownKind" };
  }
  if (s.step === 1) {
    if (/^(skip|none|no one|not sure|nobody|later|everyone)/i.test(lc))
      return { type: "skipGroups" };
    if (t.length > 160) return { type: "unclear", question: "group" };
    const groups = splitList(t);
    return groups.length ? { type: "setGroups", groups } : { type: "unclear", question: "group" };
  }
  if (s.step === 2) {
    if (NO_SITE.test(lc)) return { type: "noWebsite" };
    const url = websiteFrom(t);
    return url ? { type: "setWebsite", url } : { type: "unclear", question: "website" };
  }
  const url = websiteFrom(t);
  if (url && /site|web|www|http/i.test(t)) return { type: "setWebsite", url };
  return { type: "unclear" };
}

function addIntent(name: string, where?: string, target?: string): Intent {
  const intent: Intent = { type: "addStage", name };
  if (where && target) {
    if (/before/i.test(where)) intent.before = target;
    else intent.after = target;
  }
  return intent;
}

// ---------------------------------------------------------------- applying an intent

function findStage(stages: readonly string[], x: string): number {
  const xl = cleanName(x).toLowerCase();
  if (!xl) return -1;
  const exact = stages.findIndex((s) => s.toLowerCase() === xl);
  if (exact >= 0) return exact;
  const partial = stages
    .map((s, i) => [s, i] as const)
    .filter(([s]) => s.toLowerCase().includes(xl));
  return partial.length === 1 ? partial[0]![1] : -1;
}

function stageTaken(s: ChatCore, name: string, except = -1): boolean {
  return (
    s.stages.some((x, i) => i !== except && same(x, name)) ||
    same(s.won, name) ||
    same(s.lost, name)
  );
}

function setKind(s: ChatState, pack: string): ChatState {
  const first = s.step === 0;
  const p = packFor(pack);
  let next: ChatState = first ? s : snap(s);
  const oldGroups = next.groups;
  next = {
    ...next,
    pack: p.key,
    stages: p.stages.map((x) => x.name),
    won: p.won,
    lost: p.lost,
    menu: {},
    step: first ? 1 : next.step,
    groups: first ? [] : next.groups,
    products:
      next.productsShown && !next.site ? [...(TEMPLATE_PRODUCTS[p.key] ?? [])] : next.products,
  };
  const word = kindWord(p.key);
  const stale = first ? [] : oldGroups.filter((g) => !p.sectors.includes(g));
  if (stale.length) {
    return askFor(
      { ...next, pending: "group" },
      "group",
      `Switched: **${word}**. You picked ${bold(stale)} for the old setup. Keep them, or use the new suggestions?`,
      [answer("Keep them"), answer("Use the new suggestions")],
    );
  }
  return say({ ...next, pending: null }, `${first ? "Got it" : "Switched"}: **${word}**.`, {
    sum: true,
  });
}

function rename(s: ChatState, fromRaw: string, toRaw: string): ChatState {
  const from = cleanName(fromRaw);
  const to = cap(cleanName(toRaw));
  if (!from || !to) {
    return askFor(
      s,
      "rename",
      `Tell me the stage and the new name, like "${s.stages[1] ?? "Stage"} to Open day".`,
      renamePills(s),
    );
  }
  const i = findStage(s.stages, from);
  if (i >= 0) {
    if (stageTaken(s, to, i))
      return say({ ...s, pending: null }, `You already have a stage called **${to}**.`);
    const old = s.stages[i]!;
    const next = snap(s);
    next.stages = next.stages.map((x, j) => (j === i ? to : x));
    return say({ ...next, pending: null }, `Renamed ${old} to **${to}**.`);
  }
  if (same(s.won, from)) {
    if (stageTaken(s, to))
      return say({ ...s, pending: null }, `You already have a stage called **${to}**.`);
    return say({ ...snap(s), won: to, pending: null }, `Renamed ${s.won} to **${to}**.`);
  }
  const p = previewOf(s);
  const navHit = p.nav.find(
    (n) => n.now && same(n.now, from) && n.href !== "/dashboard" && n.href !== "/settings",
  );
  const wordHit: MenuNoun | null = same(p.productMany, from)
    ? "product"
    : same(p.sectorMany, from)
      ? "sector"
      : null;
  if (wordHit) {
    const w = menuWord(to);
    if (!w)
      return say({ ...s, pending: null }, "Use letters, digits, spaces, & ' / or - for that word.");
    return say(
      { ...snap(s), menu: { ...s.menu, [wordHit]: cap(w) }, pending: null },
      `Renamed ${from} to **${cap(w)}**.`,
    );
  }
  const menuKey = navHit ? hrefNoun(navHit.href) : null;
  if (menuKey) {
    const w = menuWord(to);
    if (!w)
      return say(
        { ...s, pending: null },
        "Menu words can use letters, digits, spaces, & ' / or -.",
      );
    return say(
      { ...snap(s), menu: { ...s.menu, [menuKey]: cap(w) }, pending: null },
      `Renamed ${navHit!.now} to **${cap(w)}** in the menu.`,
    );
  }
  const gi = s.groups.findIndex((g) => same(g, from));
  if (gi >= 0) {
    if (s.groups.some((g, j) => j !== gi && same(g, to)))
      return say({ ...s, pending: null }, `You already have **${to}**.`);
    const next = snap(s);
    const old = s.groups[gi]!;
    next.groups = next.groups.map((g, j) => (j === gi ? to : g));
    return say({ ...next, pending: null }, `Renamed ${old} to **${to}**.`);
  }
  const pi = s.products.findIndex((g) => same(g, from));
  if (pi >= 0 && s.productsShown) {
    const next = snap(s);
    const old = s.products[pi]!;
    next.products = next.products.map((g, j) => (j === pi ? to : g));
    return say({ ...next, pending: null }, `Renamed ${old} to **${to}**.`);
  }
  return askFor(
    s,
    "rename",
    `I couldn't find "${from}". Your stages are ${bold(s.stages)}. Which one did you mean?`,
    s.stages.map((x) => answer(`${x} to ${to}`)),
  );
}

function hrefNoun(href: string): MenuNoun | null {
  return href === "/pipeline"
    ? "pipeline"
    : href === "/leads"
      ? "lead"
      : href === "/accounts"
        ? "account"
        : href === "/contracts"
          ? "contract"
          : null;
}

function renamePills(s: ChatState): Suggestion[] {
  return s.stages.map((x) => ({ label: `${x} to…`, say: `${x} to `, kind: "fill" as const }));
}

function addStage(s: ChatState, nameRaw: string, after?: string, before?: string): ChatState {
  const name = cap(cleanName(nameRaw));
  if (!name) return askFor(s, "add", `What's the new stage called?`, []);
  if (s.stages.length >= CHAT_MAX_STAGES) {
    return askFor(
      s,
      null,
      `You already have ${CHAT_MAX_STAGES} stages, the most a board can hold. Remove one first?`,
      [adjust("Remove stage", "Remove a stage"), adjust("Rename stage", "Rename a stage")],
    );
  }
  if (stageTaken(s, name))
    return say({ ...s, pending: null }, `You already have a stage called **${name}**.`);
  const where = after ?? before;
  let at = s.stages.length;
  if (where) {
    const w = findStage(s.stages, where);
    if (w < 0) {
      if (same(s.won, cleanName(where)) && before) at = s.stages.length;
      else
        return askFor(
          s,
          "add",
          `I couldn't find "${cleanName(where)}". Where should **${name}** go?`,
          s.stages.map((x) => answer(`${name} after ${x}`)),
        );
    } else at = before ? w : w + 1;
  }
  const next = snap(s);
  next.stages = [...next.stages.slice(0, at), name, ...next.stages.slice(at)];
  const place = where ? ` ${before ? "before" : "after"} ${cleanName(where)}` : " at the end";
  return say({ ...next, pending: null }, `Added **${name}**${place}.`);
}

function remove(s: ChatState, raw: string): ChatState {
  const x = cleanName(raw);
  const si = s.stages.findIndex((v) => same(v, x));
  if (si >= 0) {
    if (s.stages.length <= CHAT_MIN_STAGES) {
      return askFor(
        s,
        null,
        `A board needs at least ${CHAT_MIN_STAGES} stages, so I'll keep ${bold(s.stages)}. Want to rename one instead?`,
        [adjust("Rename stage", "Rename a stage")],
      );
    }
    const next = snap(s);
    next.stages = next.stages.filter((_, j) => j !== si);
    return say({ ...next, pending: null }, `Removed **${s.stages[si]}**.`);
  }
  if (same(s.won, x) || same(s.lost, x)) {
    return say(
      { ...s, pending: null },
      `Every board keeps a final stage. You can rename **${s.won}** instead.`,
    );
  }
  const gi = s.groups.findIndex((g) => same(g, x));
  if (gi >= 0) {
    const next = snap(s);
    next.groups = next.groups.filter((_, j) => j !== gi);
    return say({ ...next, pending: null }, `Removed **${s.groups[gi]}**.`);
  }
  const pi = s.productsShown ? s.products.findIndex((g) => same(g, x)) : -1;
  if (pi >= 0) {
    const next = snap(s);
    next.products = next.products.filter((_, j) => j !== pi);
    return say({ ...next, pending: null }, `Removed **${s.products[pi]}**.`);
  }
  const options = [...s.stages, ...s.groups, ...(s.productsShown ? s.products : [])];
  return askFor(
    s,
    "remove",
    x ? `I couldn't find "${x}". Which one should I take out?` : "Which one should I take out?",
    options.map(answer),
  );
}

function setGroups(s: ChatState, add: string[]): ChatState {
  const merged = [...s.groups];
  for (const g of add) if (!merged.some((m) => same(m, g))) merged.push(g);
  if (merged.length > MAX_GROUPS) {
    return say(
      { ...s, pending: null },
      `That's more than ${MAX_GROUPS}. Keep the main ones; you can add more later in Settings.`,
    );
  }
  const added = add.filter((g) => !s.groups.some((m) => same(m, g)));
  const next = snap(s);
  next.groups = merged;
  next.groupsShown = true;
  if (next.step === 1) next.step = 2;
  const word = previewOf(next).sectorMany.toLowerCase();
  return say(
    { ...next, pending: null },
    added.length ? `Added ${bold(added)} to your ${word}.` : `You already have those.`,
  );
}

function siteDone(s: ChatState, site: string, products: string[], fromSite: boolean): ChatState {
  const next = snap(s);
  next.site = site;
  next.products = products.slice(0, MAX_SETUP_PRODUCTS);
  next.productsShown = true;
  if (!next.groupsShown) next.groupsShown = true;
  next.step = 3;
  const word = previewOf(next).productMany.toLowerCase();
  const host = site.replace(/^https?:\/\//, "").replace(/\/$/, "");
  const text = fromSite
    ? `I read ${host} and added your ${word}.`
    : site
      ? `I couldn't find your ${word} on ${host}, so I added typical ones. You can change them.`
      : `No problem, I added typical ${word}.`;
  return say({ ...next, pending: null }, text, { sum: true });
}

/**
 * Applies what the admin meant and adds Brutus's reply. Every change can be undone; the rules
 * on stages (2 to 8, unique names) and groups (up to 12) hold in every state it returns.
 */
export function applyIntent(state: ChatState, intent: Intent, ctx: TurnContext): ChatState {
  const s = state;
  switch (intent.type) {
    case "undo": {
      const last = s.history[s.history.length - 1];
      if (!last) {
        if (s.step === 0) return askFor(s, null, "There's nothing to undo yet.", KIND_CHIPS);
        return say({ ...s, pending: null }, "There's nothing to undo yet.");
      }
      const restored: ChatState = { ...s, ...last, history: s.history.slice(0, -1), pending: null };
      if (restored.step === 0) {
        return askFor(
          restored,
          null,
          `Undone. What does ${ctx.company} do, and who does it serve?`,
          KIND_CHIPS,
        );
      }
      return say(restored, "Undone.", { sum: true });
    }
    case "startOver": {
      const fresh = initialChat(ctx);
      return {
        ...fresh,
        messages: [
          ...s.messages,
          {
            who: "b" as const,
            text: `No problem, let's start again. What does ${ctx.company} do, and who does it serve?`,
          },
        ].slice(-MAX_MESSAGES),
      };
    }
    case "setKind":
      return setKind(s, intent.pack);
    case "unknownKind":
      return askFor(
        s,
        "kind",
        s.pending === "kind"
          ? "I still can't tell. Which of these is closest? If none fit, pick Something else and rename things after."
          : `Thanks. I want to get your words right: is ${ctx.company} closest to a school, a church, a business or a clinic?`,
        KIND_CHIPS,
      );
    case "ask":
      return askTopic(s, intent.topic, ctx);
    case "rename":
      if (s.step === 0) return askTopic(s, "kind", ctx);
      return rename(s, intent.from, intent.to);
    case "addStage":
      if (s.step === 0) return askTopic(s, "kind", ctx);
      return addStage(s, intent.name, intent.after, intent.before);
    case "remove":
      if (s.step === 0) return askTopic(s, "kind", ctx);
      return remove(s, intent.name);
    case "setGroups":
      if (s.step === 0) return askTopic(s, "kind", ctx);
      return setGroups(s, intent.groups.map((g) => cap(cleanName(g))).filter(Boolean));
    case "skipGroups": {
      const next = snap(s);
      next.groups = [];
      next.groupsShown = true;
      if (next.step === 1) next.step = 2;
      return say({ ...next, pending: null }, "No problem, you can add them later.");
    }
    case "keepGroups":
      return say({ ...s, pending: null }, "Kept them.", { sum: true });
    case "replaceGroups": {
      const next = snap(s);
      next.groups = packFor(s.pack).sectors.slice(0, 2);
      next.groupsShown = true;
      return say(
        { ...next, pending: null },
        `Swapped them for ${bold(next.groups)}. Tap others to add them.`,
        { sum: true },
      );
    }
    case "setProducts": {
      if (s.step === 0) return askTopic(s, "kind", ctx);
      const items = [
        ...new Set(intent.products.map((x) => cap(cleanName(x))).filter(Boolean)),
      ].slice(0, MAX_SETUP_PRODUCTS);
      const next = snap(s);
      next.products = items;
      next.productsShown = true;
      return say(
        { ...next, pending: null },
        `Updated your ${previewOf(next).productMany.toLowerCase()}: ${bold(items)}.`,
      );
    }
    case "noWebsite":
      if (s.step === 0) return askTopic(s, "kind", ctx);
      return siteDone(s, "", [...(TEMPLATE_PRODUCTS[s.pack ?? "custom"] ?? [])], false);
    case "setWebsite": {
      if (s.step === 0) return askTopic(s, "kind", ctx);
      const found = ctx.siteProducts?.length ? ctx.siteProducts : null;
      return siteDone(
        s,
        intent.url,
        found ?? [...(TEMPLATE_PRODUCTS[s.pack ?? "custom"] ?? [])],
        !!found,
      );
    }
    case "unclear":
      return unclear(s, intent.question, ctx);
  }
}

function askTopic(s: ChatState, topic: Pending, ctx: TurnContext): ChatState {
  if (topic === "kind" || s.step === 0)
    return askFor(s, "kind", `What kind of organisation is ${ctx.company}?`, KIND_CHIPS);
  const p = previewOf(s);
  switch (topic) {
    case "rename":
      return askFor(
        s,
        "rename",
        `Which stage, and what should I call it? For example "${s.stages[1] ?? s.stages[0]} to Open day".`,
        renamePills(s),
      );
    case "add":
      if (s.stages.length >= CHAT_MAX_STAGES) return addStage(s, "New stage");
      return askFor(
        s,
        "add",
        `What's the new stage called, and where does it go? For example "Interview after ${s.stages[1] ?? s.stages[0]}".`,
        [],
      );
    case "remove":
      return askFor(
        s,
        "remove",
        "Which one should I take out?",
        [...s.stages, ...s.groups].map(answer),
      );
    case "group":
      return askFor(
        s,
        "group",
        `Who else do you work with? Type a name, or say "remove" and the name to take one out.`,
        packFor(s.pack)
          .sectors.filter((x) => !s.groups.includes(x))
          .map(answer),
      );
    case "offer":
      return askFor(
        s,
        "offer",
        `What ${p.productMany.toLowerCase()} do you offer? List them with commas.`,
        [],
      );
  }
}

function unclear(s: ChatState, question: string | undefined, ctx: TurnContext): ChatState {
  if (s.step === 0) return applyIntent(s, { type: "unknownKind" }, ctx);
  if (question === "rename")
    return askFor(
      s,
      "rename",
      `Tell me the stage and the new name, like "${s.stages[1] ?? s.stages[0]} to Open day".`,
      renamePills(s),
    );
  if (question === "group" || s.step === 1)
    return askFor(
      s,
      s.pending === "group" ? "group" : null,
      "I didn't catch the groups. Tap the ones that fit, or type names separated by commas.",
      packFor(s.pack).sectors.map(answer),
    );
  if (question === "website" || s.step === 2)
    return askFor(
      s,
      null,
      `Is that your website? Paste the address, like ${exampleSite(ctx.company)}, or tell me you don't have one.`,
      [answer("We don't have one")],
    );
  const first = s.stages[0] ?? "Enquiry";
  const last = s.stages[s.stages.length - 1] ?? first;
  return askFor(
    s,
    null,
    `I'm not sure what to change there. You can say things like "rename ${first} to Enquiry", "add a stage called Interview", "remove ${last}" or "undo".`,
    nextQuestion(s).suggestions,
  );
}

function exampleSite(company: string): string {
  const slug =
    company
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "")
      .slice(0, 20) || "yourname";
  return `${slug}.co.zm`;
}

/** Adds what the admin typed to the conversation, before Brutus replies. */
export function withUserMessage(s: ChatState, text: string): ChatState {
  return {
    ...s,
    desc: s.step === 0 && !s.desc ? text.slice(0, MAX_TURN_TEXT) : s.desc,
    messages: [...s.messages, { who: "u" as const, text: text.slice(0, MAX_TURN_TEXT) }].slice(
      -MAX_MESSAGES,
    ),
  };
}

// ---------------------------------------------------------------- finishing

/** Rising probabilities strictly between 0 and 1, evenly spaced. */
export function spacedProbabilities(n: number): number[] {
  return Array.from({ length: n }, (_, i) => Math.round(((i + 1) / (n + 1)) * 100) / 100);
}

/** Short unique codes for the products: letters of the name, then a number if taken. */
export function productCodes(names: readonly string[]): string[] {
  const used = new Set<string>();
  return names.map((name) => {
    const words = name
      .toUpperCase()
      .replace(/[^A-Z0-9 ]/g, "")
      .split(/\s+/)
      .filter(Boolean);
    let base =
      (words.length > 1 ? words.map((w) => w[0]).join("") : (words[0] ?? "ITEM")).slice(0, 8) ||
      "ITEM";
    if (base.length < 2) base = (words.join("") || "ITEM").slice(0, 8);
    let code = base;
    for (let n = 2; used.has(code); n++) code = `${base.slice(0, 8)}${n}`;
    used.add(code);
    return code;
  });
}

/** What `completeOnboarding` saves for this conversation. Null until it has a kind. */
export function toOnboardingInput(s: ChatState): OnboardingInput | null {
  if (!s.pack) return null;
  const pack = packFor(s.pack);
  const probs = spacedProbabilities(s.stages.length);
  const vocabulary = vocabularyOf(s);
  const productWord = resolveVocabulary(pack.key, vocabulary).nouns.product.one;
  const codes = productCodes(s.products);
  const groups = [...new Set(s.groups.map((g) => g.trim()).filter(Boolean))];
  return {
    pack: pack.key,
    stages: [
      ...s.stages.map((name, i) => ({ stage: null, name, probability: probs[i]! })),
      { stage: WON_STAGE, name: s.won, probability: 1 },
      { stage: LOST_STAGE, name: s.lost, probability: 0 },
    ],
    ...(groups.length ? { sectors: groups } : {}),
    profile: {
      pack: pack.key,
      serves: pack.serves,
      goalUnit: null,
      vocabulary,
      disabledFeatures: [...pack.disabledFeatures],
    },
    products: s.products.slice(0, MAX_SETUP_PRODUCTS).map((name, i) => ({
      code: codes[i]!,
      name,
      category: productWord,
      listPrice: 0,
    })),
  } as OnboardingInput;
}

/** The step name saved in Organisation.onboardingStep. */
export function stepName(s: ChatCore): string {
  return ["kind", "groups", "website", "done"][s.step]!;
}

// ---------------------------------------------------------------- the checklist in the dock

/** One line of the "almost set up" checklist in the Brutus dock (D2). */
export type ChecklistStep = {
  label: string;
  detail: string | null;
  done: boolean;
  current: boolean;
};
export type SetupChecklist = { steps: ChecklistStep[]; done: number; total: number };

/**
 * What the Brutus dock shows an admin whose setup is unfinished: the chat's three questions,
 * ticked as the saved conversation answered them. Read from the saved draft, so it is never
 * ahead of or behind the chat; no draft at all is a setup not started.
 */
export function setupChecklist(raw: unknown): SetupChecklist {
  const s = readChat(raw);
  const step = s?.step ?? 0;
  const p = s ? previewOf(s) : null;
  const kind = s?.pack ? kindWord(s.pack).replace(/^(a|an) /, "") : null;
  const details: (string | null)[] = [
    s && kind ? `${kind}, ${s.stages.length + 1} stages` : null,
    s && p ? (s.groups.length ? listWords(s.groups) : `No ${p.sectorMany.toLowerCase()}`) : null,
    s && p
      ? s.products.length
        ? count(s.products.length, p.productMany)
        : `No ${p.productMany.toLowerCase()} yet`
      : null,
  ];
  const labels = ["About you", "Who you serve", "What you offer"];
  const steps = labels.map((label, i) => ({
    label,
    detail: step > i ? details[i]! : null,
    done: step > i,
    current: step === i,
  }));
  const done = steps.filter((x) => x.done).length;
  return { steps, done, total: steps.length };
}
