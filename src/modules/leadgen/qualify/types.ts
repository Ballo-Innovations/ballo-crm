// leadgen qualify bot (E13-16): the automatic first reply on message channels and, on chat
// channels, a short scripted flow that asks for company, town and service, one at a time.

/** Channels that get the automatic first reply. */
export const FIRST_REPLY_CHANNELS = ["WHATSAPP", "FACEBOOK", "INSTAGRAM", "SMS", "EMAIL"] as const;
export type BotChannel = (typeof FIRST_REPLY_CHANNELS)[number];

/** Chat channels, where the scripted questions follow the first reply. Email gets the reply only. */
export const CHAT_CHANNELS: readonly BotChannel[] = ["WHATSAPP", "FACEBOOK", "INSTAGRAM", "SMS"];

/** Where an answer goes: the lead's company, or an enriched field with the quote as provenance. */
export type FlowField = "company" | "town" | "service";

/** One question of the flow, in order. The wording comes from the organisation's template. */
export type FlowStep = { key: FlowField; field: FlowField };

/** The flow, as a table: add, remove or reorder a question here only. */
export const QUALIFY_FLOW: readonly FlowStep[] = [
  { key: "company", field: "company" },
  { key: "town", field: "town" },
  { key: "service", field: "service" },
];

/** The flow stops after this many questions in a row without an answer. */
export const MAX_UNANSWERED = 2;
/** No second automatic first reply to the same person within this many hours. */
export const NO_REPEAT_HOURS = 24;

/**
 * The bot's wording. `{name}` is the person's first name, `{organisation}` the organisation's name.
 * An organisation's own template (the source's `qualifyBot.wording` in its config) overrides any
 * of these; the rest fall back to the default.
 */
export type BotWording = {
  greeting: string;
  company: string;
  town: string;
  service: string;
  done: string;
  handover: string;
};

export const DEFAULT_WORDING: BotWording = {
  greeting:
    "Hello {name}, thank you for contacting {organisation}. A member of our team will reply to you soon.",
  company: "While you wait, what is the name of your company?",
  town: "Which town are you in?",
  service: "Which service do you need?",
  done: "Thank you. {organisation} has your details and a person will follow up here shortly.",
  handover: "Of course. A person from {organisation} will reply to you here.",
};

/**
 * The per-source switch and wording, read from the LeadSource row's `config.qualifyBot`. The bot
 * is off for a source until `enabled` is true.
 */
export type BotConfig = { enabled: boolean; wording: Partial<BotWording> };

/** Phrases that ask for a person, in English, Bemba and Nyanja (normalised, lower case). */
export const HUMAN_PHRASES: readonly string[] = [
  "human",
  "a person",
  "real person",
  "agent",
  "speak to someone",
  "talk to someone",
  "call me",
  "representative",
  "umuntu",
  "munthu",
];

/** What the bot does next on a thread. */
export type BotAction =
  | { kind: "none"; reason: BotSkip }
  | { kind: "first"; text: string; step: FlowField | null }
  | {
      kind: "ask";
      text: string;
      step: FlowField;
      answer: { field: FlowField; value: string } | null;
    }
  | { kind: "done"; text: string; answer: { field: FlowField; value: string } | null }
  | { kind: "handover"; text: string };

export type BotSkip =
  | "NOT_MESSAGE_CHANNEL"
  | "SWITCHED_OFF"
  | "DO_NOT_CONTACT"
  | "STOP"
  | "REP_REPLIED"
  | "RECENTLY_REPLIED"
  | "OUTSIDE_WINDOW"
  | "NOT_OPEN"
  | "FINISHED"
  | "UNANSWERED"
  | "NOTHING_NEW";
