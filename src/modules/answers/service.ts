// answers module - product answers from the knowledge base (E16-02).
//
// Pure business logic - no DB access, no I/O. Unit tests: `service.test.ts`.
// A question about a product, a price, a service level, a prerequisite or a competitor is
// answered only from what the organisation wrote down: product sheets and their questions,
// pricing rules, battlecards and objections. Retrieval is rules in code; Brutus only words the
// reply, and `acceptGrounded` refuses any wording that says something the passages do not.

import { formatMoney } from "@/lib/money";
import { checkFacts } from "@/modules/intelligence/narrative/service";
import type { SheetContent } from "@/modules/knowledge/service";
import { priceQuote, type PricedProduct, type RuleConfig } from "@/modules/pricing/service";

export type PassageKind = "SHEET" | "FAQ" | "PRICE" | "BATTLECARD" | "OBJECTION";

/** What a passage is about, so a question on a topic finds the passages on it. */
export type Topic =
  "price" | "sla" | "prerequisites" | "availability" | "specs" | "competitor" | "objection";

export type Passage = {
  /** Stable within one knowledge base, for example `sheet:DIA:sla`. */
  id: string;
  kind: PassageKind;
  /** What the source link says, for example "Dedicated Internet: Service level". */
  title: string;
  text: string;
  /** Where the sheet or card is. */
  href: string;
  productCode: string | null;
  /** The competitor a battlecard passage is about. */
  competitor: string | null;
  topics: readonly Topic[];
};

export type KnowledgeSheet = SheetContent & { code: string; name: string; category: string };

export type KnowledgeCard = {
  id: string;
  name: string;
  strengths: string;
  weaknesses: string;
  positioning: string;
  questions: string;
};

export type KnowledgeObjection = {
  id: string;
  text: string;
  answer: string;
  productCode: string | null;
};

export type KnowledgeBase = {
  sheets: readonly KnowledgeSheet[];
  priced: readonly PricedProduct[];
  cards: readonly KnowledgeCard[];
  objections: readonly KnowledgeObjection[];
};

export const sheetHref = (code: string) => `/products?open=${encodeURIComponent(code)}`;
export const cardHref = (id: string) => `/competitors?open=${encodeURIComponent(id)}`;
export const objectionHref = (id: string) => `/playbook?open=${encodeURIComponent(`o:${id}`)}`;

const percent = (bps: number) => `${bps / 100}%`;

/** One pricing rule in words. Every figure is the rule's own. */
function ruleLine(rule: RuleConfig, names: Map<string, string>, currency: string): string {
  const money = (n: number) => formatMoney(n, currency);
  switch (rule.kind) {
    case "TIER":
      return rule.tiers
        .map((t) => `From ${t.minQty} units the price is ${money(t.unitPrice)} per unit a year.`)
        .join(" ");
    case "TERM":
      return rule.steps
        .map((s) => `A contract of ${s.minMonths} months or more takes ${percent(s.bps)} off.`)
        .join(" ");
    case "VOLUME":
      return `A line of ${money(rule.minTotal)} or more takes ${percent(rule.bps)} off.`;
    case "BUNDLE":
      return `Bought together with ${rule.withCodes
        .map((c) => names.get(c) ?? c)
        .join(" and ")} it takes ${percent(rule.bps)} off.`;
  }
}

/**
 * The list price in words. The figures come from `priceQuote` for one unit over twelve months,
 * never from a model: the same function that prices a quote.
 */
export function priceText(
  product: PricedProduct,
  catalogue: readonly PricedProduct[],
  currency: string,
): string {
  const listed = { ...product, rules: [] };
  const line = priceQuote([listed], [{ productCode: product.code, quantity: 1, termMonths: 12 }])
    .lines[0]!;
  const names = new Map(catalogue.map((p) => [p.code, p.name]));
  const parts = [
    `${product.name} has a list price of ${formatMoney(line.unitPrice, currency)} per unit a year.`,
    line.setupFee > 0
      ? `The one-off setup fee is ${formatMoney(line.setupFee, currency)}.`
      : "There is no setup fee.",
    ...product.rules.map((r) => ruleLine(r, names, currency)),
  ];
  return parts.filter(Boolean).join(" ");
}

const SHEET_PARTS: readonly {
  key: keyof SheetContent;
  label: string;
  topics: readonly Topic[];
}[] = [
  { key: "summary", label: "What it is", topics: [] },
  { key: "audience", label: "Who it is for", topics: [] },
  { key: "benefits", label: "Benefits", topics: [] },
  { key: "specs", label: "Technical specs", topics: ["specs"] },
  { key: "sla", label: "Service level", topics: ["sla"] },
  { key: "prerequisites", label: "Prerequisites", topics: ["prerequisites"] },
  { key: "availability", label: "Availability and coverage", topics: ["availability"] },
];

function sectionText(sheet: KnowledgeSheet, key: keyof SheetContent): string {
  if (key === "benefits") return sheet.benefits.join(". ");
  if (key === "specs") return sheet.specs.map((r) => `${r.name}: ${r.value}`).join(". ");
  if (key === "faqs") return "";
  return sheet[key];
}

/** Every passage the knowledge base holds. A section nobody wrote makes no passage. */
export function buildPassages(kb: KnowledgeBase, currency: string): Passage[] {
  const out: Passage[] = [];
  for (const sheet of kb.sheets) {
    for (const part of SHEET_PARTS) {
      const text = sectionText(sheet, part.key).trim();
      if (!text) continue;
      out.push({
        id: `sheet:${sheet.code}:${part.key}`,
        kind: "SHEET",
        title: `${sheet.name}: ${part.label}`,
        text,
        href: sheetHref(sheet.code),
        productCode: sheet.code,
        competitor: null,
        topics: part.topics,
      });
    }
    sheet.faqs.forEach((faq, i) => {
      out.push({
        id: `faq:${sheet.code}:${i}`,
        kind: "FAQ",
        title: `${sheet.name}: ${faq.question}`,
        text: faq.answer,
        href: sheetHref(sheet.code),
        productCode: sheet.code,
        competitor: null,
        topics: topicsOf(faq.question),
      });
    });
  }
  for (const product of kb.priced) {
    out.push({
      id: `price:${product.code}`,
      kind: "PRICE",
      title: `${product.name}: Price`,
      text: priceText(product, kb.priced, currency),
      href: sheetHref(product.code),
      productCode: product.code,
      competitor: null,
      topics: ["price"],
    });
  }
  for (const card of kb.cards) {
    const parts: [string, string][] = [
      ["How we position against them", card.positioning],
      ["Their strengths", card.strengths],
      ["Their weaknesses", card.weaknesses],
      ["Questions to ask", card.questions],
    ];
    for (const [label, text] of parts) {
      if (!text.trim()) continue;
      out.push({
        id: `card:${card.id}:${label}`,
        kind: "BATTLECARD",
        title: `${card.name}: ${label}`,
        text: text.trim(),
        href: cardHref(card.id),
        productCode: null,
        competitor: card.name,
        topics: ["competitor"],
      });
    }
  }
  for (const o of kb.objections) {
    out.push({
      id: `objection:${o.id}`,
      kind: "OBJECTION",
      title: `Objection: ${o.text}`,
      text: o.answer,
      href: objectionHref(o.id),
      productCode: o.productCode,
      competitor: null,
      topics: ["objection"],
    });
  }
  return out;
}

// ---------- What a question asks ----------

const TOPIC_WORDS: readonly [Topic, RegExp][] = [
  [
    "price",
    /\b(price[ds]?|prices|pricing|cost|costs|costing|fee|fees|charge|charges|tariff|rate card)\b/,
  ],
  ["sla", /\b(sla|slas|service level|service levels|uptime|downtime|response time|fix time)\b/],
  [
    "prerequisites",
    /\b(prerequisite|prerequisites|requirement|requirements|required|need before|needed before|need to have|need in place)\b/,
  ],
  ["availability", /\b(coverage|covered|which towns|which areas|which provinces|rolled out)\b/],
  ["specs", /\b(spec|specs|specification|specifications|bandwidth|capacity|technical details)\b/],
  [
    "competitor",
    /\b(competitor|competitors|compete|competes|versus|vs|compare|compared|comparison|better than|alternative to|up against)\b/,
  ],
  [
    "objection",
    /\b(objection|objections|too expensive|push back|pushback|what do i say|how do i answer|how do i respond)\b/,
  ],
];

const plain = (text: string) =>
  text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[’']s\b/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** The topics a question names. */
export function topicsOf(question: string): Topic[] {
  const q = plain(question);
  return TOPIC_WORDS.filter(([, re]) => re.test(q)).map(([topic]) => topic);
}

/** Words that say nothing about what is asked. */
const STOP = new Set(
  "a an and are as at be but by can could do does for from had has have how i if in is it its me my of on or our should so than that the their them then there these they this to us was we what when where which who why will with would you your about any tell give need know want please get got much many".split(
    " ",
  ),
);

/** The words of a question that carry its meaning, without plurals. */
export function contentWords(question: string): string[] {
  return [
    ...new Set(
      plain(question)
        .split(" ")
        .filter((w) => w.length >= 3 && !STOP.has(w))
        .map((w) => (w.length > 4 && w.endsWith("s") ? w.slice(0, -1) : w)),
    ),
  ];
}

/** How a product can be named: its code, its name, and each part of a name with a slash. */
function productNames(p: { code: string; name: string }): string[] {
  const parts = p.name
    .replace(/\(.*?\)/g, " ")
    .split("/")
    .map((s) => s.trim());
  return [...new Set([p.code, p.name, ...parts].map(plain).filter((s) => s.length >= 3))];
}

const named = (q: string, term: string) => ` ${q} `.includes(` ${term} `);

export type Asked = {
  topics: Topic[];
  /** Codes of the products the question names. */
  products: string[];
  /** Names of the competitors the question names. */
  competitors: string[];
  words: string[];
};

/** What the question names: topics, products and competitors of this knowledge base. */
export function readQuestion(question: string, kb: KnowledgeBase): Asked {
  const q = plain(question);
  const catalogue = new Map<string, { code: string; name: string }>();
  for (const p of [...kb.sheets, ...kb.priced]) catalogue.set(p.code, p);
  const products = [...catalogue.values()]
    .filter((p) => productNames(p).some((n) => named(q, n)))
    .map((p) => p.code);
  const topics = topicsOf(question);
  // "How much is Fibre Broadband?" asks the price; "how much is my pipeline worth?" does not.
  if (products.length && /\bhow much\b/.test(q) && !topics.includes("price")) topics.push("price");
  return {
    topics,
    products,
    competitors: kb.cards.filter((c) => named(q, plain(c.name))).map((c) => c.name),
    words: contentWords(question),
  };
}

/**
 * Whether a question belongs to the knowledge base at all. A topic word alone is enough ("how
 * much is it?"); a product or competitor named with no topic also counts ("what is Fibre
 * Broadband?"). Anything else is left to the other intents.
 */
export function isProductQuestion(asked: Asked): boolean {
  return asked.topics.length > 0 || asked.products.length > 0 || asked.competitors.length > 0;
}

/**
 * Whether Brutus chat answers from the knowledge base or from the user's records. A topic with
 * a product or competitor named is always a product question. Otherwise the records win when
 * the question is one they answer ("which deals need attention"), and the knowledge base takes
 * what is left over and names a topic, a product or a competitor.
 */
export function routesToKnowledge(asked: Asked, recordsCanAnswer: boolean): boolean {
  const names = asked.products.length > 0 || asked.competitors.length > 0;
  if (asked.topics.length > 0 && names) return true;
  return !recordsCanAnswer && isProductQuestion(asked);
}

export const RETRIEVE_LIMIT = 4;

/** Points for one passage against a question. Zero means it is not an answer. */
export function scorePassage(p: Passage, asked: Asked): number {
  const onProduct = p.productCode !== null && asked.products.includes(p.productCode);
  const onCompetitor = p.competitor !== null && asked.competitors.includes(p.competitor);
  // A question that names a product is not answered from another product's sheet.
  if (asked.products.length && p.productCode !== null && !onProduct) return 0;
  if (asked.competitors.length && p.competitor !== null && !onCompetitor) return 0;
  // A question about a competitor alone is answered from its battlecard, not from a product's
  // sheet that happens to share a word or a topic with it.
  if (asked.competitors.length && !asked.products.length && !onCompetitor) return 0;

  const onTopic = p.topics.some((t) => asked.topics.includes(t));
  // A question on a topic is answered only by passages on it: a price question never gets a
  // benefits paragraph, so an unwritten service level is a gap, not a guess.
  if (asked.topics.length && !onTopic) return 0;

  const title = plain(p.title);
  const text = plain(p.text);
  let words = 0;
  for (const w of asked.words) {
    if (title.includes(w)) words += 3;
    else if (text.includes(w)) words += 1;
  }
  const entity = (onProduct ? 8 : 0) + (onCompetitor ? 8 : 0);
  const topic = onTopic ? 6 : 0;
  // With nothing named and no topic, half the words of the question must be in the passage.
  if (!entity && !topic) {
    const hit = asked.words.filter((w) => title.includes(w) || text.includes(w)).length;
    if (!asked.words.length || hit * 2 < asked.words.length) return 0;
  }
  // A product named with no topic: lead with what it is.
  const lead = entity && !asked.topics.length && p.id.endsWith(":summary") ? 4 : 0;
  return entity + topic + words + lead;
}

/** The passages that answer a question, best first. Ties go by title, so the order is stable. */
export function retrieve(
  passages: readonly Passage[],
  asked: Asked,
  limit: number = RETRIEVE_LIMIT,
): Passage[] {
  return passages
    .map((p) => ({ p, score: scorePassage(p, asked) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.p.title.localeCompare(b.p.title))
    .slice(0, limit)
    .map((x) => x.p);
}

// ---------- The guard ----------

export const GROUNDED_LIMITS = { maxChars: 900, maxSentences: 8 };

/** Promises of service that must be in a passage to be said. */
const COMMITMENT =
  /\b(guarantee[ds]?|guaranteed|next business day|same day|round the clock|within the hour|money back|free of charge|for free|no extra cost|unlimited)\b/g;

/** Capitalised words that are ordinary English, not names. */
const PLAIN_CAPITALS = new Set(
  "i ok yes no sla faq vat we you it the a an our your this that they there here for and but or if in on at to of with from as please thanks thank hello hi".split(
    " ",
  ),
);

/** Capitalised words that are not the first of their sentence: the names a reply uses. */
function namesIn(text: string): string[] {
  const out: string[] = [];
  for (const sentence of text.split(/(?<=[.!?:])\s+|\n+/)) {
    const words = sentence.split(/\s+/).filter(Boolean);
    words.forEach((raw, i) => {
      const word = raw.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, "").replace(/[’']s$/, "");
      if (!/^[A-Z][A-Za-z0-9&-]+$/.test(word)) return;
      const next = (words[i + 1] ?? "").replace(/^[^A-Za-z0-9]+/, "");
      // The first word of a sentence is capitalised anyway; it counts when a second one follows.
      if (i === 0 && !/^[A-Z]/.test(next)) return;
      out.push(word);
    });
  }
  return out;
}

export type GroundedFacts = {
  passages: readonly Pick<Passage, "title" | "text">[];
  /** Every product of the organisation; one that is not in the passages may not be named. */
  catalogue: readonly { code: string; name: string }[];
  /** Every competitor the organisation tracks. */
  competitors: readonly string[];
  currency: string;
  /** Names that may always be used: the organisation's own, the person being answered. */
  allowedNames?: readonly string[];
  limits?: { maxChars: number; maxSentences: number };
};

export type Grounded = { ok: true; text: string } | { ok: false; reason: string };

/**
 * Checks a worded reply against the passages it was written from. Refuses one that is empty,
 * too long or unfinished, or that contains a number, a product, a service level or a company
 * name that is not in the passages. Returns the tidied text when it passes.
 */
export function acceptGrounded(reply: string, f: GroundedFacts): Grounded {
  const texts = f.passages.flatMap((p) => [p.title, p.text]);
  const base = checkFacts(reply, {
    texts,
    numbers: [],
    currency: f.currency,
    ownProducts: [],
    catalogue: f.catalogue,
    limits: f.limits ?? GROUNDED_LIMITS,
  });
  if (!base.ok) return base;

  const known = ` ${plain(texts.join(" "))} `;
  const said = plain(base.text);
  const strayCompany = f.competitors.some(
    (name) => named(said, plain(name)) && !known.includes(` ${plain(name)} `),
  );
  if (strayCompany) return { ok: false, reason: "company not in the passages" };

  const promises = base.text.toLowerCase().match(COMMITMENT) ?? [];
  if (promises.some((p) => !known.includes(` ${plain(p)} `))) {
    return { ok: false, reason: "service level not in the passages" };
  }

  const allowed = new Set((f.allowedNames ?? []).flatMap((n) => plain(n).split(" ")));
  const strayName = namesIn(base.text).some((word) => {
    const w = plain(word);
    if (!w || PLAIN_CAPITALS.has(w) || allowed.has(w)) return false;
    return !known.includes(` ${w} `) && !known.includes(` ${w}s `);
  });
  if (strayName) return { ok: false, reason: "name not in the passages" };

  return { ok: true, text: base.text };
}

// ---------- Wording ----------

const clip = (text: string, max: number) =>
  text.length <= max ? text : `${text.slice(0, max - 3).trimEnd()}...`;

/** What Brutus is sent: the question and the numbered passages, nothing else. */
export function buildAnswerPrompt(question: string, passages: readonly Passage[]): string {
  return [
    "Answer the question for a sales colleague, using only the passages below.",
    "Use two to four plain sentences. Do not add any number, price, product, service level or company name that is not in the passages. If the passages do not answer the question, say so.",
    `Question: ${question.trim()}`,
    "Passages:",
    ...passages.map((p, i) => `[${i + 1}] ${p.title}. ${clip(p.text, 600)}`),
  ].join("\n");
}

/** The answer with no model: the passages themselves. */
export function fallbackAnswer(passages: readonly Passage[]): string {
  return passages.map((p) => `${p.title}. ${clip(p.text, 400)}`).join("\n");
}

/** "I do not have that", with who keeps the knowledge base. */
export function noAnswerText(keepers: readonly string[]): string {
  const who =
    keepers.length === 0
      ? "an admin"
      : keepers.length === 1
        ? keepers[0]!
        : `${keepers.slice(0, -1).join(", ")} or ${keepers.at(-1)}`;
  return `I do not have that. It is not in the product sheets, prices, battlecards or objection answers. Ask ${who}, who can add it. I have noted the question for them.`;
}

export type AnswerSource = { label: string; detail: string; href: string };

const KIND_LABEL: Record<PassageKind, string> = {
  SHEET: "Product sheet",
  FAQ: "Common question",
  PRICE: "Price list",
  BATTLECARD: "Battlecard",
  OBJECTION: "Objection answer",
};

/** One link per sheet or card used, in the order they were used. */
export function sourcesOf(passages: readonly Passage[]): AnswerSource[] {
  const seen = new Set<string>();
  const out: AnswerSource[] = [];
  for (const p of passages) {
    const key = `${p.kind}:${p.href}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ label: clip(p.title, 80), detail: KIND_LABEL[p.kind], href: p.href });
  }
  return out;
}

/** The question as it is compared: asked twice in other capitals is one gap. */
export function normaliseQuestion(question: string): string {
  return plain(question).slice(0, 300);
}
