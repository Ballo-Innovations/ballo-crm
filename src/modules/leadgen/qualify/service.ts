// leadgen qualify bot (E13-16) - pure rules: whether the automatic first reply goes out, which
// question comes next, when the flow stops, and the wording from the organisation's template.

import type { LeadChannel, MessageDirection } from "@prisma/client";

import { repliedByRep, replyWindow } from "@/modules/leadgen/conversations/service";
import { isStopMessage, normaliseText } from "@/modules/privacy/service";

import {
  CHAT_CHANNELS,
  DEFAULT_WORDING,
  FIRST_REPLY_CHANNELS,
  HUMAN_PHRASES,
  MAX_UNANSWERED,
  QUALIFY_FLOW,
  type BotAction,
  type BotChannel,
  type BotConfig,
  type BotWording,
  type FlowField,
} from "./types";

/** Hours after an unanswered question before it is asked once more. */
export const NUDGE_HOURS = 4;
const ANSWER_MAX = 200;
const WORDING_MAX = 500;

export function isBotChannel(c: LeadChannel | string): c is BotChannel {
  return (FIRST_REPLY_CHANNELS as readonly string[]).includes(c);
}

/**
 * The bot's switch and wording from a source's config. Off until the organisation turns it on for
 * the source (`qualifyBot.enabled: true`), so nobody is messaged by surprise; default wording.
 */
export function readBotConfig(config: unknown): BotConfig {
  const raw =
    config && typeof config === "object" && "qualifyBot" in config
      ? (config as { qualifyBot: unknown }).qualifyBot
      : null;
  const bot = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const wordingRaw =
    bot.wording && typeof bot.wording === "object" ? (bot.wording as Record<string, unknown>) : {};
  const wording: Partial<BotWording> = {};
  for (const key of Object.keys(DEFAULT_WORDING) as (keyof BotWording)[]) {
    const v = wordingRaw[key];
    if (typeof v === "string" && v.trim()) wording[key] = v.trim().slice(0, WORDING_MAX);
  }
  return { enabled: bot.enabled === true, wording };
}

/** One line of the organisation's wording with the person's first name and its own name. */
export function botText(
  key: keyof BotWording,
  wording: Partial<BotWording>,
  fill: { name: string; organisation: string },
): string {
  const first = fill.name.trim().split(/\s+/)[0] ?? "";
  const known = first && !/^unknown$/i.test(first) ? first : "";
  return (wording[key] ?? DEFAULT_WORDING[key])
    .replace(/ \{name\}/g, known ? ` ${known}` : "")
    .replace(/\{name\}/g, known)
    .replace(/\{organisation\}/g, fill.organisation.trim() || "our team");
}

/** The person asks for a human, in any supported language. */
export function asksForHuman(text: string | null | undefined): boolean {
  const t = ` ${normaliseText(text)} `;
  return HUMAN_PHRASES.some((p) => t.includes(` ${p} `));
}

export type BotMessage = {
  channel: LeadChannel;
  direction: MessageDirection;
  body: string;
  sentAt: Date;
  sentById: string | null;
};

export type BotInput = {
  channel: LeadChannel;
  config: BotConfig;
  organisation: string;
  contactName: string;
  /** The person is on the do-not-contact list (E13-46). */
  listed: boolean;
  /** The lead is still being worked (not rejected, converted or lost). */
  open: boolean;
  /** The lead's thread, oldest first. */
  messages: readonly BotMessage[];
  /** An automatic first reply went to the same person (any lead) in the last 24 hours. */
  recentlyReplied: boolean;
  now: Date;
};

type Asked = { kind: "step"; index: number } | { kind: "end" };

/** What an automatic message on the thread was: which question it asked, or the end. */
function whatWasAsked(body: string, texts: Record<keyof BotWording, string>): Asked {
  for (let i = 0; i < QUALIFY_FLOW.length; i++) {
    if (body.trim().endsWith(texts[QUALIFY_FLOW[i]!.key])) return { kind: "step", index: i };
  }
  // The greeting alone, the end of the flow, a handover, or wording that has changed since: the
  // flow does not go on from it.
  return { kind: "end" };
}

/**
 * What the bot does next on a lead's thread. Nothing for a channel it does not serve, a source
 * with the bot off, a do-not-contact person, a STOP, once a person has replied, outside the reply
 * window, or a second first reply to the same person within 24 hours. Otherwise the first reply
 * (with the first question on chat channels), the next question with the answer to the last, the
 * closing line, or a handover when they ask for a person. Stops after two unanswered questions.
 */
export function decideBotAction(input: BotInput): BotAction {
  const { channel, config } = input;
  if (!isBotChannel(channel)) return { kind: "none", reason: "NOT_MESSAGE_CHANNEL" };
  if (!config.enabled) return { kind: "none", reason: "SWITCHED_OFF" };
  if (input.listed) return { kind: "none", reason: "DO_NOT_CONTACT" };
  if (!input.open) return { kind: "none", reason: "NOT_OPEN" };
  const inbound = input.messages.filter((m) => m.direction === "IN");
  if (inbound.some((m) => isStopMessage(m.body))) return { kind: "none", reason: "STOP" };
  if (repliedByRep(input.messages)) return { kind: "none", reason: "REP_REPLIED" };
  if (!replyWindow(channel, input.messages, input.now).open)
    return { kind: "none", reason: "OUTSIDE_WINDOW" };

  const fill = { name: input.contactName, organisation: input.organisation };
  const texts = Object.fromEntries(
    (Object.keys(DEFAULT_WORDING) as (keyof BotWording)[]).map((k) => [
      k,
      botText(k, config.wording, fill),
    ]),
  ) as Record<keyof BotWording, string>;
  const chat = CHAT_CHANNELS.includes(channel);
  const autos = input.messages.filter((m) => m.direction === "OUT" && m.sentById === null);

  if (autos.length === 0) {
    if (input.recentlyReplied) return { kind: "none", reason: "RECENTLY_REPLIED" };
    const wantsPerson = inbound.some((m) => asksForHuman(m.body));
    const first = chat && !wantsPerson ? QUALIFY_FLOW[0]! : null;
    return {
      kind: "first",
      text: first ? `${texts.greeting}\n\n${texts[first.key]}` : texts.greeting,
      step: first?.key ?? null,
    };
  }
  if (!chat) return { kind: "none", reason: "FINISHED" };

  const last = autos[autos.length - 1]!;
  const asked = whatWasAsked(last.body, texts);
  if (asked.kind === "end") return { kind: "none", reason: "FINISHED" };
  const step = QUALIFY_FLOW[asked.index]!;
  const after = inbound.filter((m) => m.sentAt.getTime() > last.sentAt.getTime());

  if (after.length === 0) {
    // Questions in a row with no answer between them.
    let unanswered = 0;
    for (let i = input.messages.length - 1; i >= 0; i--) {
      const m = input.messages[i]!;
      if (m.direction === "IN") break;
      if (m.sentById === null) unanswered++;
    }
    if (unanswered >= MAX_UNANSWERED) return { kind: "none", reason: "UNANSWERED" };
    if (input.now.getTime() - last.sentAt.getTime() < NUDGE_HOURS * 3_600_000)
      return { kind: "none", reason: "NOTHING_NEW" };
    return { kind: "ask", text: texts[step.key], step: step.key, answer: null };
  }

  if (after.some((m) => asksForHuman(m.body))) return { kind: "handover", text: texts.handover };
  const value = after
    .map((m) => m.body.trim())
    .filter(Boolean)
    .join(" ")
    .slice(0, ANSWER_MAX);
  const answer = value ? { field: step.field, value } : null;
  const next = QUALIFY_FLOW[asked.index + 1];
  if (!next) return { kind: "done", text: texts.done, answer };
  return { kind: "ask", text: texts[next.key], step: next.key, answer };
}

/** The lead fields an answer fills: the company only while it is still unknown. */
export function answerPatch(
  answer: { field: FlowField; value: string },
  lead: { company: string; enrichment: unknown },
  unknownCompany: string,
  at: Date,
): { company?: string; enrichment: Record<string, unknown> } {
  const prior =
    lead.enrichment && typeof lead.enrichment === "object" && !Array.isArray(lead.enrichment)
      ? (lead.enrichment as Record<string, unknown>)
      : {};
  const enrichment = {
    ...prior,
    [answer.field]: {
      value: answer.value,
      quote: answer.value,
      url: null,
      at: at.toISOString(),
      by: "qualify-bot",
    },
  };
  return answer.field === "company" && lead.company === unknownCompany
    ? { company: answer.value.slice(0, 120), enrichment }
    : { enrichment };
}
