// leadbot module - the qualify bot and the AI sales agent on message channels (E13-16, E16-04).
//
// Pure business logic - no DB access, no I/O. Unit tests: `service.test.ts`.
// The flow, its wording and the hand-over rules are tables here, not scattered ifs. In qualify
// mode the bot sends a first reply and asks three questions, one at a time. In agent mode it
// also answers product questions from the knowledge base and offers a meeting; it hands over to
// a person whenever the rules say so. It never writes a price, a date or a promise of its own.

import { LeadChannel } from "@prisma/client";
import { z } from "zod";

import { isStopMessage } from "@/modules/privacy/service";

/** The lead sources a bot can answer on, by their key in the source registry. */
export const BOT_SOURCES = [
  { key: "whatsapp", label: "WhatsApp" },
  { key: "sms", label: "SMS" },
  { key: "facebook-messenger", label: "Messenger" },
  { key: "instagram-dm", label: "Instagram" },
  { key: "email", label: "Email" },
] as const;
export type BotSourceKey = (typeof BOT_SOURCES)[number]["key"];

export const BOT_MODES = ["off", "qualify", "agent"] as const;
export type BotMode = (typeof BOT_MODES)[number];

export const BOT_MODE_LABEL: Record<BotMode, string> = {
  off: "Off",
  qualify: "First reply and three questions",
  agent: "AI agent: answers, qualifies and books",
};

export const GREETING_MAX = 400;

/** The per-source switch and wording, kept under `bot` in the source's config. */
export const botSettingsSchema = z.object({
  mode: z.enum(BOT_MODES).default("off"),
  /** The first reply. Empty uses the default. `{organisation}` is the organisation's name. */
  greeting: z
    .string()
    .trim()
    .max(GREETING_MAX, `Keep the first reply under ${GREETING_MAX} characters.`)
    .default(""),
});
export type BotSettings = z.infer<typeof botSettingsSchema>;

export const BOT_OFF: BotSettings = { mode: "off", greeting: "" };

/** The bot settings in a source's stored config, or off when there are none. */
export function readBotSettings(sourceConfig: unknown): BotSettings {
  const bot =
    typeof sourceConfig === "object" && sourceConfig !== null
      ? (sourceConfig as Record<string, unknown>).bot
      : undefined;
  const parsed = botSettingsSchema.safeParse(bot ?? {});
  return parsed.success ? parsed.data : BOT_OFF;
}

/** Channels a bot may reply on. */
export const BOT_CHANNELS: readonly LeadChannel[] = [
  LeadChannel.WHATSAPP,
  LeadChannel.FACEBOOK,
  LeadChannel.INSTAGRAM,
  LeadChannel.SMS,
  LeadChannel.EMAIL,
];

/** Chat channels run the question flow; email gets the first reply only. */
export const CHAT_CHANNELS: readonly LeadChannel[] = [
  LeadChannel.WHATSAPP,
  LeadChannel.FACEBOOK,
  LeadChannel.INSTAGRAM,
  LeadChannel.SMS,
];

/**
 * How long after the person's message a reply may still go, in hours. The Meta channels close
 * their window after a day; SMS and email have none.
 */
export const REPLY_WINDOW_HOURS: Partial<Record<LeadChannel, number>> = {
  [LeadChannel.WHATSAPP]: 24,
  [LeadChannel.FACEBOOK]: 24,
  [LeadChannel.INSTAGRAM]: 24,
};

/** No second first reply to the same person inside this. */
export const FIRST_REPLY_GAP_HOURS = 24;
/** The flow stops after this many questions the person did not answer. */
export const MAX_MISSES = 2;
/** The agent hands over after this many questions it could not ground. */
export const MAX_UNGROUNDED = 2;
/** Booking slots offered at once. */
export const SLOTS_OFFERED = 3;

export const withinWindow = (channel: LeadChannel, inboundAt: Date, now: Date): boolean => {
  const hours = REPLY_WINDOW_HOURS[channel];
  return hours === undefined || now.getTime() - inboundAt.getTime() <= hours * 3_600_000;
};

// ---------- The flow and its wording ----------

export const FLOW = [
  { key: "company", ask: "Which company or organisation are you with?" },
  { key: "town", ask: "Which town or area are you in?" },
  { key: "service", ask: "Which service do you need?" },
] as const;
export type FlowKey = (typeof FLOW)[number]["key"];

export const WORDS = {
  greeting:
    "Hello, thank you for contacting {organisation}. I am an automated assistant, and a person from our team will follow up with you.",
  retry: "Sorry, I did not catch that.",
  done: "Thank you. I have passed this to our team and a person will follow up with you shortly.",
  human:
    "Of course. I am an automated assistant, so I am passing you to a person from {organisation}, who will follow up with you shortly.",
  handover:
    "I am an automated assistant and that needs a person, so I am passing you to our team at {organisation}. Someone will follow up with you shortly.",
  noAnswer:
    "I am an automated assistant and I do not have that information. I have noted your question for our team.",
  offer:
    "Thank you. A person from our team can meet you. Reply with the number of the time that suits you, or NONE if none does:",
  booked:
    "You are booked for {slot}. I am an automated assistant, and a person from {organisation} will meet you then.",
  slotTaken:
    "That time has just been taken. A person from our team will follow up with you to find another.",
} as const;

/** Fills `{organisation}` and `{slot}`; anything else in braces is left as written. */
export function fill(text: string, values: { organisation: string; slot?: string }): string {
  return text
    .replaceAll("{organisation}", values.organisation.trim() || "our team")
    .replaceAll("{slot}", values.slot ?? "");
}

export const askOf = (key: FlowKey): string => FLOW.find((f) => f.key === key)!.ask;

/** The first question the lead has no answer to yet, in flow order. */
export function nextQuestion(known: Record<FlowKey, boolean>): FlowKey | null {
  return FLOW.find((f) => !known[f.key])?.key ?? null;
}

// ---------- Reading what the person wrote ----------

const lower = (text: string) =>
  ` ${text
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/[^\p{L}\p{N}%?]+/gu, " ")
    .trim()} `;

/** Asking for a person, in English, Bemba or Nyanja. */
const HUMAN =
  /\b(human|agent|a person|real person|representative|operator|speak to|talk to|call me|munthu|umuntu)\b/;

export function asksForHuman(text: string): boolean {
  return HUMAN.test(lower(text));
}

export type HandoverReason =
  | "HUMAN_ASKED"
  | "PRICE"
  | "CONTRACT"
  | "COMPLAINT"
  | "NO_SOURCE"
  | "UNGROUNDED"
  | "QUALIFIED"
  | "UNQUALIFIED"
  | "BOOKED";

export const HANDOVER_LABEL: Record<HandoverReason, string> = {
  HUMAN_ASKED: "Asked for a person",
  PRICE: "Asked about price beyond the list price",
  CONTRACT: "Asked about a contract",
  COMPLAINT: "Made a complaint",
  NO_SOURCE: "Asked something the knowledge base does not cover",
  UNGROUNDED: "Two questions the agent could not answer",
  QUALIFIED: "Qualified, no meeting booked",
  UNQUALIFIED: "Answered the questions, below the qualify rule",
  BOOKED: "Qualified and booked a meeting",
};

/**
 * What the agent never handles itself, in the order they are checked. A table: each row is a
 * reason and the words that raise it.
 */
export const HANDOVER_RULES: readonly { reason: HandoverReason; words: RegExp }[] = [
  {
    reason: "COMPLAINT",
    words:
      /\b(complain|complaint|complaints|unhappy|not happy|disappointed|terrible|useless|refund|compensation|been down|is down|not working|still waiting|poor service|bad service|escalate|ombudsman|regulator|lawyer)\b/,
  },
  {
    reason: "CONTRACT",
    words:
      /\b(contract|contracts|agreement|terms and conditions|sign up|signing|cancel|cancellation|terminate|termination|penalty|notice period|lock in|renewal terms)\b/,
  },
  {
    reason: "PRICE",
    words:
      /\b(discount|discounts|cheaper|best price|better price|lower price|negotiate|negotiable|special price|special offer|promo|promotion|deal|quote|quotation|proposal|budget|match the price|price match|bulk|instalment|installment|pay monthly|payment plan|credit terms|how much for \d+)\b/,
  },
];

/** The first hand-over rule the message raises, or null. */
export function handoverTrigger(text: string): HandoverReason | null {
  const t = lower(text);
  return HANDOVER_RULES.find((r) => r.words.test(t))?.reason ?? null;
}

/** A question the person asks us, as opposed to an answer to ours. */
export function isQuestion(text: string): boolean {
  const t = lower(text);
  return (
    t.includes("?") ||
    /^ (what|which|when|where|who|why|how|do you|does|can you|could you|is there|are there|is it|have you) /.test(
      t,
    )
  );
}

/** An answer to one of our questions: some words, and not a question back. */
export function looksLikeAnswer(text: string): boolean {
  const letters = text.replace(/[^\p{L}\p{N}]/gu, "");
  return letters.length >= 2 && !isQuestion(text);
}

/** The answer as it is kept on the lead: one line, trimmed. */
export function cleanAnswer(text: string): string {
  return text.replace(/\s+/g, " ").trim().slice(0, 120);
}

/** "2", "2.", "option 2", "the second": which slot the person picked, from 0, or null. */
export function pickedSlot(text: string, offered: number): number | null {
  const t = lower(text);
  const digit = t.match(/ (\d) /)?.[1];
  const words = ["first", "second", "third"];
  const index = digit
    ? Number(digit) - 1
    : words.findIndex((w) => t.includes(` ${w} `) || t.includes(` ${w.slice(0, 3)} `));
  return index >= 0 && index < offered ? index : null;
}

// ---------- The conversation so far ----------

/** What the bot's last message recorded, kept in the message's meta. */
export type BotMark = {
  /** The question it asked, "slots" when it offered times, or null when it asked nothing. */
  asked: FlowKey | "slots" | null;
  /** Questions the person has not answered so far. */
  misses: number;
  /** Questions the agent could not ground so far. */
  ungrounded: number;
  /** The times offered, as ISO strings with the host, when `asked` is "slots". */
  slots: { startsAt: string; hostId: string }[];
  /** True once the bot has finished or handed over: it says nothing more. */
  closed: boolean;
};

export const NO_MARK: BotMark = { asked: null, misses: 0, ungrounded: 0, slots: [], closed: false };

/** The mark stored on a bot message, or null when the message carries none. */
export function readMark(meta: unknown): BotMark | null {
  const bot =
    typeof meta === "object" && meta !== null ? (meta as Record<string, unknown>).bot : null;
  if (typeof bot !== "object" || bot === null) return null;
  const b = bot as Record<string, unknown>;
  const asked =
    b.asked === "slots" || FLOW.some((f) => f.key === b.asked)
      ? (b.asked as BotMark["asked"])
      : null;
  const slots = Array.isArray(b.slots)
    ? b.slots.flatMap((s) => {
        const row = s as Record<string, unknown> | null;
        return row && typeof row.startsAt === "string" && typeof row.hostId === "string"
          ? [{ startsAt: row.startsAt, hostId: row.hostId }]
          : [];
      })
    : [];
  return {
    asked,
    misses: typeof b.misses === "number" ? b.misses : 0,
    ungrounded: typeof b.ungrounded === "number" ? b.ungrounded : 0,
    slots,
    closed: b.closed === true,
  };
}

export type Turn = {
  direction: "IN" | "OUT";
  /** Written by the bot, not a person. */
  automated: boolean;
  meta: unknown;
};

export type Conversation = {
  /** The bot has sent something on this lead. */
  started: boolean;
  /** A person on our side has written. */
  repReplied: boolean;
  mark: BotMark;
};

/** Where the conversation stands, from its messages oldest first. */
export function readConversation(turns: readonly Turn[]): Conversation {
  const out = turns.filter((t) => t.direction === "OUT");
  const bot = out.filter((t) => t.automated);
  const last = bot.findLast((t) => readMark(t.meta) !== null);
  return {
    started: bot.length > 0,
    repReplied: out.some((t) => !t.automated),
    mark: last ? readMark(last.meta)! : NO_MARK,
  };
}

// ---------- The decision ----------

export type Silence =
  | "OFF"
  | "KILLED"
  | "NOT_A_MESSAGE_CHANNEL"
  | "STOP"
  | "REP_REPLIED"
  | "CLOSED"
  | "WINDOW"
  | "RECENT"
  | "NOTHING_TO_SAY";

export type Fill = { key: FlowKey; value: string };

export type Move =
  | { kind: "SILENT"; reason: Silence }
  /** The first reply, with the first question on a chat channel. */
  | { kind: "GREET"; ask: FlowKey | null }
  /** Keep the answer, ask the next question (or the same one again). */
  | { kind: "ASK"; fill: Fill | null; ask: FlowKey; retry: boolean; misses: number }
  /** Every question is answered: thank them and stop (qualify mode). */
  | { kind: "DONE"; fill: Fill | null }
  /** Stop asking: the person did not answer twice (qualify mode). */
  | { kind: "GIVE_UP" }
  /** Agent mode: say a person will follow up, and record the hand-over. */
  | { kind: "HANDOVER"; reason: HandoverReason; fill: Fill | null }
  /** Agent mode: answer the question from the knowledge base, then carry on. */
  | { kind: "ANSWER" }
  /** Agent mode: every question is answered; check the qualify rule and offer a meeting. */
  | { kind: "QUALIFY"; fill: Fill | null }
  /** Agent mode: the person picked one of the offered times. */
  | { kind: "BOOK"; slot: { startsAt: string; hostId: string } };

export type MoveInput = {
  settings: BotSettings;
  /** The organisation's kill switch: the agent says nothing at all. */
  killed: boolean;
  channel: LeadChannel;
  inbound: string;
  conversation: Conversation;
  /** Which answers the lead already has. */
  known: Record<FlowKey, boolean>;
  /** The channel's reply window is still open for this message. */
  windowOpen: boolean;
  /** A first reply went to this person on another lead in the last 24 hours. */
  greetedRecently: boolean;
};

/**
 * What the bot does with one message from a lead. The stop rules come first and hold in both
 * modes: off, a STOP, a rep who has replied, a finished flow, a closed reply window, a first
 * reply already sent to this person today. Then a request for a person. In agent mode the
 * hand-over rules and the person's own questions come before the flow.
 */
export function decideMove(input: MoveInput): Move {
  const { settings, conversation: c, inbound } = input;
  const agent = settings.mode === "agent";
  if (settings.mode === "off") return { kind: "SILENT", reason: "OFF" };
  if (agent && input.killed) return { kind: "SILENT", reason: "KILLED" };
  if (!BOT_CHANNELS.includes(input.channel)) {
    return { kind: "SILENT", reason: "NOT_A_MESSAGE_CHANNEL" };
  }
  if (isStopMessage(inbound)) return { kind: "SILENT", reason: "STOP" };
  if (c.repReplied) return { kind: "SILENT", reason: "REP_REPLIED" };
  if (c.mark.closed) return { kind: "SILENT", reason: "CLOSED" };
  if (!input.windowOpen) return { kind: "SILENT", reason: "WINDOW" };
  if (!c.started && input.greetedRecently) return { kind: "SILENT", reason: "RECENT" };

  const chat = CHAT_CHANNELS.includes(input.channel);
  if (asksForHuman(inbound)) return { kind: "HANDOVER", reason: "HUMAN_ASKED", fill: null };
  if (agent) {
    const trigger = handoverTrigger(inbound);
    if (trigger) return { kind: "HANDOVER", reason: trigger, fill: null };
  }
  if (!c.started) {
    // An agent answers a first message that is a question; otherwise the first reply goes.
    if (agent && chat && isQuestion(inbound)) return { kind: "ANSWER" };
    return { kind: "GREET", ask: chat ? nextQuestion(input.known) : null };
  }
  if (!chat) return { kind: "SILENT", reason: "NOTHING_TO_SAY" };

  if (agent && c.mark.asked === "slots") {
    const picked = pickedSlot(inbound, c.mark.slots.length);
    if (picked !== null) return { kind: "BOOK", slot: c.mark.slots[picked]! };
    if (isQuestion(inbound)) return { kind: "ANSWER" };
    return { kind: "HANDOVER", reason: "QUALIFIED", fill: null };
  }
  if (agent && isQuestion(inbound)) return { kind: "ANSWER" };

  const asked = c.mark.asked;
  if (asked === null || asked === "slots") return { kind: "SILENT", reason: "NOTHING_TO_SAY" };
  if (!looksLikeAnswer(inbound)) {
    const misses = c.mark.misses + 1;
    if (misses >= MAX_MISSES) {
      return agent ? { kind: "HANDOVER", reason: "QUALIFIED", fill: null } : { kind: "GIVE_UP" };
    }
    return { kind: "ASK", fill: null, ask: asked, retry: true, misses };
  }
  const answer: Fill = { key: asked, value: cleanAnswer(inbound) };
  const next = nextQuestion({ ...input.known, [asked]: true });
  if (next) return { kind: "ASK", fill: answer, ask: next, retry: false, misses: c.mark.misses };
  return agent ? { kind: "QUALIFY", fill: answer } : { kind: "DONE", fill: answer };
}

// ---------- The organisation's qualify rule ----------

export type QualifyFacts = {
  known: Record<FlowKey, boolean>;
  /** The lead's fit score, when the organisation scores leads. */
  fitScore: number | null;
  /** The source's own bar: a lead under it is not offered a meeting. */
  threshold: number;
  /** Triage called it something other than a sales enquiry. */
  notSales: boolean;
};

/**
 * Whether a lead is offered a meeting: every question answered, triage sees a sales enquiry,
 * and its fit score, when it has one, is at or over the source's threshold.
 */
export function passesQualifyRule(f: QualifyFacts): boolean {
  if (FLOW.some((q) => !f.known[q.key])) return false;
  if (f.notSales) return false;
  return f.fitScore === null || f.fitScore >= f.threshold;
}

// ---------- Hand-over summary ----------

export type SummaryTurn = { direction: "IN" | "OUT"; automated: boolean; body: string };

/** What was asked and answered, for the person who takes the conversation over. */
export function handoverSummary(input: {
  reason: HandoverReason;
  answers: Partial<Record<FlowKey, string>>;
  turns: readonly SummaryTurn[];
  slot?: string | null;
}): string {
  const lines = [`Reason: ${HANDOVER_LABEL[input.reason]}.`];
  for (const q of FLOW) {
    const value = input.answers[q.key];
    if (value) lines.push(`${q.key[0]!.toUpperCase()}${q.key.slice(1)}: ${value}`);
  }
  if (input.slot) lines.push(`Meeting: ${input.slot}`);
  const theirs = input.turns.filter((t) => t.direction === "IN" && isQuestion(t.body));
  if (theirs.length) {
    lines.push("They asked:");
    for (const t of theirs.slice(-4)) lines.push(`- ${cleanAnswer(t.body)}`);
  }
  const last = input.turns.findLast((t) => t.direction === "IN");
  if (last) lines.push(`Last message: ${cleanAnswer(last.body)}`);
  return lines.join("\n");
}

/** The offered times as a numbered list. */
export function slotLines(labels: readonly string[]): string {
  return labels.map((label, i) => `${i + 1}. ${label}`).join("\n");
}

// ---------- Counts per source ----------

export type SourceStats = {
  sourceKey: string;
  label: string;
  /** Conversations the bot or agent wrote in. */
  handled: number;
  handedOver: number;
  booked: number;
};

/** Per source: conversations handled, handed over and booked. Sources with none are left out. */
export function sourceStats(
  handled: readonly { sourceKey: string | null; leadId: string }[],
  handovers: readonly { sourceKey: string | null; leadId: string; reason: string }[],
): SourceStats[] {
  const label = (key: string) => BOT_SOURCES.find((s) => s.key === key)?.label ?? key;
  const rows = new Map<
    string,
    { handled: Set<string>; handedOver: Set<string>; booked: Set<string> }
  >();
  const row = (key: string | null) => {
    const k = key ?? "other";
    if (!rows.has(k)) rows.set(k, { handled: new Set(), handedOver: new Set(), booked: new Set() });
    return rows.get(k)!;
  };
  for (const h of handled) row(h.sourceKey).handled.add(h.leadId);
  for (const h of handovers) {
    const r = row(h.sourceKey);
    r.handled.add(h.leadId);
    if (h.reason === "BOOKED") r.booked.add(h.leadId);
    else r.handedOver.add(h.leadId);
  }
  return [...rows.entries()]
    .map(([sourceKey, r]) => ({
      sourceKey,
      label: label(sourceKey),
      handled: r.handled.size,
      handedOver: r.handedOver.size,
      booked: r.booked.size,
    }))
    .sort((a, b) => b.handled - a.handled || a.label.localeCompare(b.label));
}
