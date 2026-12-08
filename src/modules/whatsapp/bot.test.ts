import { describe, expect, it } from "vitest";

import {
  botConfigSchema,
  decideBotReply,
  DEFAULT_BOT,
  isAway,
  localClock,
  mentions,
  readBotConfig,
  type BotConfig,
  type BotContext,
} from "./bot";

const bot: BotConfig = {
  ...DEFAULT_BOT,
  enabled: true,
  welcome: "Welcome to Luangwa Networks.",
  rules: [{ keywords: ["price", "fibre plan"], reply: "Plans start at our standard rate." }],
  away: { enabled: true, openHour: 8, closeHour: 17, weekends: false, message: "We're closed." },
  fallback: "A person will reply soon.",
  handoverKeyword: "agent",
  handoverReply: "Handing you to the team.",
};
// Tuesday, 10:00: open.
const ctx = (over: Partial<BotContext> = {}): BotContext => ({
  message: "hello",
  firstToday: false,
  handedOver: false,
  localHour: 10,
  localDay: 2,
  ...over,
});

describe("mentions", () => {
  it("matches whole words and phrases, any case and punctuation", () => {
    expect(mentions("What's the PRICE?", "price")).toBe(true);
    expect(mentions("tell me about your fibre   plan!", "fibre plan")).toBe(true);
    expect(mentions("priceless", "price")).toBe(false);
    expect(mentions("anything", "")).toBe(false);
  });
});

describe("decideBotReply", () => {
  it("stays quiet when off or the message is empty", () => {
    expect(decideBotReply({ ...bot, enabled: false }, ctx())).toBeNull();
    expect(decideBotReply(bot, ctx({ message: "  " }))).toBeNull();
  });
  it("hands over to a person on the handover word, then stays quiet", () => {
    expect(decideBotReply(bot, ctx({ message: "Can I talk to an agent" }))).toEqual({
      reply: "Handing you to the team.",
      reason: "HANDOVER",
      handover: true,
    });
    expect(decideBotReply(bot, ctx({ handedOver: true, message: "price?" }))).toBeNull();
  });
  it("answers a keyword rule, with the welcome in front the first time", () => {
    expect(decideBotReply(bot, ctx({ message: "price please" }))).toEqual({
      reply: "Plans start at our standard rate.",
      reason: "RULE",
    });
    expect(decideBotReply(bot, ctx({ message: "price", firstToday: true }))?.reply).toBe(
      "Welcome to Luangwa Networks.\n\nPlans start at our standard rate.",
    );
  });
  it("answers keyword rules even when closed", () => {
    expect(decideBotReply(bot, ctx({ message: "price", localHour: 22 }))?.reason).toBe("RULE");
  });
  it("sends the away message once when closed or at the weekend", () => {
    expect(decideBotReply(bot, ctx({ localHour: 20, firstToday: true }))).toEqual({
      reply: "We're closed.",
      reason: "AWAY",
    });
    expect(decideBotReply(bot, ctx({ localDay: 6, firstToday: true }))?.reason).toBe("AWAY");
    expect(decideBotReply(bot, ctx({ localHour: 20 }))).toBeNull();
  });
  it("welcomes first, then falls back", () => {
    expect(decideBotReply(bot, ctx({ firstToday: true }))?.reason).toBe("WELCOME");
    expect(decideBotReply(bot, ctx())).toEqual({
      reply: "A person will reply soon.",
      reason: "FALLBACK",
    });
    expect(decideBotReply({ ...bot, fallback: "" }, ctx())).toBeNull();
  });
});

describe("isAway", () => {
  it("is open inside office hours on weekdays", () => {
    expect(isAway(bot.away, 8, 1)).toBe(false);
    expect(isAway(bot.away, 17, 1)).toBe(true);
    expect(isAway({ ...bot.away, weekends: true }, 9, 0)).toBe(false);
    expect(isAway({ ...bot.away, enabled: false }, 3, 0)).toBe(false);
  });
});

describe("botConfigSchema", () => {
  it("refuses an away window that closes before it opens, or without a message", () => {
    const r = botConfigSchema.safeParse({
      ...bot,
      away: { ...bot.away, openHour: 17, closeHour: 8, message: "" },
    });
    expect(r.success).toBe(false);
    expect(r.error?.issues.map((i) => i.path.join("."))).toEqual(
      expect.arrayContaining(["away.closeHour", "away.message"]),
    );
  });
  it("refuses a bot switched on with nothing to say", () => {
    const r = botConfigSchema.safeParse({
      enabled: true,
      welcome: "",
      rules: [],
      fallback: "",
      away: { enabled: false, openHour: 8, closeHour: 17, weekends: false, message: "" },
    });
    expect(r.success).toBe(false);
  });
  it("reads stored settings, and the defaults (off) for junk", () => {
    expect(readBotConfig(bot)).toEqual(bot);
    expect(readBotConfig({ nope: 1 })).toEqual(DEFAULT_BOT);
    expect(readBotConfig(null).enabled).toBe(false);
  });
});

describe("localClock", () => {
  it("reads the hour and weekday in the organisation's time zone", () => {
    // Monday 2026-12-07 22:30 UTC is Tuesday 00:30 in Lusaka (UTC+2).
    expect(localClock(new Date("2026-12-07T22:30:00Z"), "Africa/Lusaka")).toEqual({
      hour: 0,
      day: 2,
    });
  });
});
