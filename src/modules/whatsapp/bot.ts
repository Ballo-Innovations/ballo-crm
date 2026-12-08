// The WhatsApp auto-reply bot: rules only (no model writes to customers, ADR-002). Pure: given
// the organisation's settings and one inbound message, what (if anything) the bot answers.
import { z } from "zod";

const text = (max: number) => z.string().trim().max(max, `Keep it under ${max} characters.`);

export const botRuleSchema = z.object({
  /** Words or short phrases; a message containing any of them gets the reply. */
  keywords: z
    .array(z.string().trim().min(1).max(40))
    .min(1, "Add at least one keyword.")
    .max(10, "Up to 10 keywords a rule."),
  reply: text(1000).min(1, "Write the reply."),
});

const hour = z.coerce.number().int().min(0).max(23);

export const botConfigSchema = z
  .object({
    enabled: z.boolean(),
    /** Sent once a day, the first time someone writes. Empty = no welcome. */
    welcome: text(1000).default(""),
    rules: z.array(botRuleSchema).max(20, "Up to 20 rules.").default([]),
    away: z
      .object({
        enabled: z.boolean(),
        /** Office hours in the organisation's time zone; outside them the away message goes. */
        openHour: hour,
        closeHour: hour,
        weekends: z.boolean().default(false),
        message: text(1000).default(""),
      })
      .default({ enabled: false, openHour: 8, closeHour: 17, weekends: false, message: "" }),
    /** When nothing else matched. Empty = the bot stays quiet and a person answers. */
    fallback: text(1000).default(""),
    /** A message with this word hands the chat to a person: the bot stays quiet for 24 hours. */
    handoverKeyword: z.string().trim().max(40).default("agent"),
    handoverReply: text(1000).default(""),
  })
  .superRefine((c, ctx) => {
    if (c.away.enabled && c.away.openHour >= c.away.closeHour)
      ctx.addIssue({
        code: "custom",
        path: ["away", "closeHour"],
        message: "Closing must be after opening.",
      });
    if (c.away.enabled && !c.away.message)
      ctx.addIssue({
        code: "custom",
        path: ["away", "message"],
        message: "Write the away message.",
      });
    if (c.enabled && !c.welcome && !c.rules.length && !c.fallback && !c.away.enabled)
      ctx.addIssue({
        code: "custom",
        path: ["welcome"],
        message: "Give the bot something to say: a welcome, a rule or a fallback.",
      });
  });

export type BotRule = z.infer<typeof botRuleSchema>;
export type BotConfig = z.infer<typeof botConfigSchema>;

export const DEFAULT_BOT: BotConfig = {
  enabled: false,
  welcome: "Hi! Thanks for messaging us. How can we help?",
  rules: [
    {
      keywords: ["price", "pricing", "cost", "quote"],
      reply: "We'll put a quote together for you. Tell us what you need and we'll get back to you.",
    },
  ],
  away: {
    enabled: false,
    openHour: 8,
    closeHour: 17,
    weekends: false,
    message: "Thanks for your message. We're closed right now and will reply when we open.",
  },
  fallback: "",
  handoverKeyword: "agent",
  handoverReply: "Sure, someone from our team will reply here shortly.",
};

/** The stored settings, or the defaults (off) when none or unreadable. */
export function readBotConfig(raw: unknown): BotConfig {
  const parsed = botConfigSchema.safeParse(raw);
  return parsed.success ? parsed.data : DEFAULT_BOT;
}

/** Lowercased words and spaces only, for matching. */
function norm(s: string): string {
  return ` ${s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()} `;
}

/** Whether the message contains the keyword as whole words ("price" matches "the price?"). */
export function mentions(message: string, keyword: string): boolean {
  const k = norm(keyword).trim();
  return !!k && norm(message).includes(` ${k} `);
}

export type BotContext = {
  message: string;
  /** No bot reply to this person in the last 24 hours. */
  firstToday: boolean;
  /** Someone asked for a person in the last 24 hours. */
  handedOver: boolean;
  /** Hour and weekday (0 = Sunday) in the organisation's time zone. */
  localHour: number;
  localDay: number;
};

export type BotReply = {
  reply: string;
  reason: "HANDOVER" | "RULE" | "AWAY" | "WELCOME" | "FALLBACK";
  handover?: boolean;
};

/** Outside office hours (and on weekends, unless they are open). */
export function isAway(away: BotConfig["away"], hour: number, day: number): boolean {
  if (!away.enabled) return false;
  if (!away.weekends && (day === 0 || day === 6)) return true;
  return hour < away.openHour || hour >= away.closeHour;
}

/**
 * The bot's answer, or null when it stays quiet. In order: a request for a person; quiet while
 * a person has the chat; a keyword rule (with the welcome in front the first time); the away
 * message; the welcome; the fallback.
 */
export function decideBotReply(config: BotConfig, ctx: BotContext): BotReply | null {
  if (!config.enabled || !ctx.message.trim()) return null;
  if (config.handoverKeyword && mentions(ctx.message, config.handoverKeyword))
    return config.handoverReply
      ? { reply: config.handoverReply, reason: "HANDOVER", handover: true }
      : null;
  if (ctx.handedOver) return null;
  const welcome = ctx.firstToday && config.welcome ? config.welcome : "";
  const rule = config.rules.find((r) => r.keywords.some((k) => mentions(ctx.message, k)));
  if (rule) return { reply: welcome ? `${welcome}\n\n${rule.reply}` : rule.reply, reason: "RULE" };
  if (isAway(config.away, ctx.localHour, ctx.localDay)) {
    // Once a day is enough: a second message while closed waits for a person.
    return ctx.firstToday ? { reply: config.away.message, reason: "AWAY" } : null;
  }
  if (welcome) return { reply: welcome, reason: "WELCOME" };
  if (config.fallback) return { reply: config.fallback, reason: "FALLBACK" };
  return null;
}

/** Hour and weekday of `at` in a time zone. */
export function localClock(at: Date, timeZone: string): { hour: number; day: number } {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    hourCycle: "h23",
    weekday: "short",
  }).formatToParts(at);
  const hour = Number(parts.find((p) => p.type === "hour")?.value ?? 0);
  const wd = parts.find((p) => p.type === "weekday")?.value ?? "Mon";
  const day = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(wd);
  return { hour, day: day < 0 ? 1 : day };
}
