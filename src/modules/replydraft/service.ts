// replydraft module - Brutus drafts a reply in a thread (E16-03).
//
// Pure business logic - no DB access, no I/O. Unit tests: `service.test.ts`.
// A draft is only a proposal: the rep reads it, edits it and presses Send. It may say only
// what the thread, the record and the retrieved knowledge say (`acceptGrounded`), and it may
// not promise a price, a date or a discount that is not on the record (`acceptDraft`). When it
// fails either check the rep gets their best matching template instead, with a note.

import { acceptGrounded, type Grounded, type GroundedFacts } from "@/modules/answers/service";

export type DraftChannel = "sms" | "email" | "whatsapp";

/** How long a draft may be on each channel: one SMS part, a short WhatsApp, a short email. */
export const DRAFT_LIMITS: Record<DraftChannel, { maxChars: number; maxSentences: number }> = {
  sms: { maxChars: 160, maxSentences: 2 },
  whatsapp: { maxChars: 500, maxSentences: 4 },
  email: { maxChars: 900, maxSentences: 7 },
};

export type ThreadLine = { direction: "in" | "out"; body: string };

/** What is on the record a draft may lean on. */
export type RecordFacts = {
  /** The person being answered. */
  firstName: string;
  company: string;
  sender: string;
  organisation: string;
  /** The open deal, when the account has one. */
  deal: {
    name: string;
    stage: string;
    amount: string;
    closeDate: string;
    products: string[];
  } | null;
};

export const HISTORY_LINES = 6;

/** The last lines of the thread, oldest first, each clipped. */
export function recentLines(messages: readonly ThreadLine[]): ThreadLine[] {
  return messages
    .filter((m) => m.body.trim())
    .slice(-HISTORY_LINES)
    .map((m) => ({ direction: m.direction, body: m.body.trim().slice(0, 600) }));
}

/** The customer's latest message: what the draft answers. Null when they have not written. */
export function lastInbound(messages: readonly ThreadLine[]): string | null {
  return messages.findLast((m) => m.direction === "in" && m.body.trim())?.body.trim() ?? null;
}

/** The record as lines of fact, the same lines the guard checks a draft against. */
export function recordLines(r: RecordFacts): string[] {
  return [
    `Customer: ${r.firstName} at ${r.company}`,
    `Sender: ${r.sender} at ${r.organisation}`,
    ...(r.deal
      ? [
          `Open deal: ${r.deal.name}, at the ${r.deal.stage} stage, worth ${r.deal.amount} a year, expected to close on ${r.deal.closeDate}`,
          ...(r.deal.products.length
            ? [`Products on the deal: ${r.deal.products.join(", ")}`]
            : []),
        ]
      : ["Open deal: none"]),
  ];
}

const CHANNEL_WORDS: Record<DraftChannel, string> = {
  sms: "an SMS of at most 160 characters, one or two sentences",
  whatsapp: "a WhatsApp message of at most 500 characters, two to four sentences",
  email: "the body of an email of at most 900 characters, three to six sentences",
};

/** What Brutus is sent: the thread, the record and the passages, nothing else. */
export function buildDraftPrompt(input: {
  channel: DraftChannel;
  lines: readonly ThreadLine[];
  record: RecordFacts;
  passages: readonly { title: string; text: string }[];
}): string {
  return [
    `Write ${CHANNEL_WORDS[input.channel]} from the sender to the customer, answering the customer's last message.`,
    "Use only the conversation, the record and the passages below. Do not add any number, price, product, service level or company name that is not in them.",
    "Do not promise a price, a date or a discount that is not on the record. If the customer asks for something that is not below, say you will check and come back.",
    "No greeting line, no sign-off, no quotation marks, no long dashes.",
    "Conversation, oldest first:",
    ...input.lines.map((l) => `${l.direction === "in" ? "Customer" : "Us"}: ${l.body}`),
    "Record:",
    ...recordLines(input.record),
    ...(input.passages.length
      ? [
          "Passages:",
          ...input.passages.map((p, i) => `[${i + 1}] ${p.title}. ${p.text.slice(0, 600)}`),
        ]
      : ["Passages: none"]),
  ].join("\n");
}

// ---------- The promise check ----------

const MONTH =
  "january|february|march|april|may|june|july|august|september|october|november|december";
const DAY = "monday|tuesday|wednesday|thursday|friday|saturday|sunday";

/** Words that name a day or a deadline. "May" counts only next to a day or a year. */
const DATE_WORDS = new RegExp(
  [
    `\\b(?:${DAY})\\b`,
    `\\b(?:${MONTH.replace("|may", "")})\\b`,
    `\\b\\d{1,2}(?:st|nd|rd|th)? may\\b|\\bmay \\d{1,4}\\b`,
    "\\b(?:today|tonight|tomorrow|this week|next week|this month|next month|end of (?:the )?(?:day|week|month|quarter|year))\\b",
    "\\bwithin \\d+ (?:working |business )?(?:hours?|days?|weeks?|months?)\\b",
    "\\bin \\d+ (?:working |business )?(?:hours?|days?|weeks?|months?)\\b",
    "\\b\\d{1,2}[/-]\\d{1,2}(?:[/-]\\d{2,4})?\\b",
  ].join("|"),
  "g",
);

/** Words that offer money off or something for nothing. */
const DISCOUNT_WORDS =
  /\b(?:discount(?:s|ed)?|% off|percent off|money off|reduced (?:price|rate)|special (?:price|rate|offer)|waive[ds]?|waiver|free(?: of charge)?|complimentary|no charge|on the house|rebate|cash ?back)\b/g;

/** A price being promised: a currency amount, or "for only 500". */
const PRICE_WORDS = /\b(?:price|cost|fee|rate)s? (?:is|are|will be|of|at|from) \S*\d[\d,.]*/g;

const flat = (text: string) => text.toLowerCase().replace(/\s+/g, " ");

/**
 * A draft may not promise a price, a date or a discount that is not on the record or in the
 * passages. Returns the first promise it finds with nothing behind it, or null.
 */
export function unbackedPromise(draft: string, known: readonly string[]): string | null {
  const said = flat(draft);
  const facts = flat(known.join(" \n "));
  for (const [what, pattern] of [
    ["discount", DISCOUNT_WORDS],
    ["date", DATE_WORDS],
    ["price", PRICE_WORDS],
  ] as const) {
    for (const [match] of said.matchAll(pattern)) {
      if (!facts.includes(match)) return `${what} not on the record`;
    }
  }
  return null;
}

export type DraftFacts = Omit<GroundedFacts, "passages" | "limits" | "allowedNames"> & {
  channel: DraftChannel;
  lines: readonly ThreadLine[];
  record: RecordFacts;
  passages: readonly { title: string; text: string }[];
};

/**
 * Checks a drafted reply: grounded in the thread, the record and the passages, within the
 * channel's length, and promising no price, date or discount that is not there.
 */
export function acceptDraft(reply: string, f: DraftFacts): Grounded {
  const record = recordLines(f.record);
  const thread = f.lines.map((l) => l.body);
  const all = [
    ...f.passages,
    { title: "Record", text: record.join(" ") },
    { title: "Conversation", text: thread.join(" ") },
  ];
  const grounded = acceptGrounded(reply, {
    passages: all,
    catalogue: f.catalogue,
    competitors: f.competitors,
    currency: f.currency,
    allowedNames: [f.record.firstName, f.record.company, f.record.sender, f.record.organisation],
    limits: DRAFT_LIMITS[f.channel],
  });
  if (!grounded.ok) return grounded;
  // What the customer wrote is not a promise of ours: a date or a discount they asked for does
  // not put it on the record.
  const ours = f.lines.filter((l) => l.direction === "out").map((l) => l.body);
  const promise = unbackedPromise(grounded.text, [
    ...f.passages.flatMap((p) => [p.title, p.text]),
    ...record,
    ...ours,
  ]);
  return promise ? { ok: false, reason: promise } : grounded;
}

// ---------- The fallback ----------

export type OfferedTemplate = {
  id: string;
  name: string;
  subject: string | null;
  body: string;
  stageKey: string | null;
};

const words = (text: string) =>
  new Set(
    text
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 4),
  );

/**
 * The template that best fits the conversation: one written for the deal's stage first, then
 * the one sharing the most words with the customer's last message; ties go by name. Templates
 * for another stage are never offered.
 */
export function bestTemplate<T extends OfferedTemplate>(
  templates: readonly T[],
  want: { stageKey: string | null; lastInbound: string | null },
): T | null {
  const asked = words(want.lastInbound ?? "");
  const scored = templates
    .filter((t) => t.stageKey === null || t.stageKey === want.stageKey)
    .map((t) => {
      const mine = words(`${t.name} ${t.subject ?? ""} ${t.body}`);
      let shared = 0;
      for (const w of asked) if (mine.has(w)) shared += 1;
      return { t, score: (t.stageKey !== null ? 5 : 0) + shared };
    })
    .sort((a, b) => b.score - a.score || a.t.name.localeCompare(b.t.name));
  return scored[0]?.t ?? null;
}

/** What the rep gets when there is no template either: a holding line that promises nothing. */
export const HOLDING_REPLY = "Thank you for your message. Let me check and come back to you.";

export const NOTE_TEMPLATE = (name: string) =>
  `Brutus could not draft this one, so this is your template "${name}". Check it before you send.`;
export const NOTE_HOLDING =
  "Brutus could not draft this one and no template fits, so this is a holding reply. Edit it before you send.";
