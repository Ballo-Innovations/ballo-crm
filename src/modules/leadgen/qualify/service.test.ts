import { describe, expect, it } from "vitest";

import {
  answerPatch,
  asksForHuman,
  botText,
  decideBotAction,
  NUDGE_HOURS,
  readBotConfig,
  type BotInput,
  type BotMessage,
} from "./service";
import { QUALIFY_FLOW, type BotWording } from "./types";

// E13-16: the qualify bot's rules, as a table in code, with no channel and no database.

const NOW = new Date("2026-12-08T12:00:00.000Z");
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000);
const fill = { name: "Bwalya Mulenga", organisation: "Kafue Foods" };
const text = (k: keyof BotWording) => botText(k, {}, fill);

const inMsg = (
  body: string,
  minutes: number,
  channel: BotMessage["channel"] = "WHATSAPP",
): BotMessage => ({
  channel,
  direction: "IN",
  body,
  sentAt: ago(minutes),
  sentById: null,
});
const bot = (body: string, minutes: number): BotMessage => ({
  channel: "WHATSAPP",
  direction: "OUT",
  body,
  sentAt: ago(minutes),
  sentById: null,
});

function input(over: Partial<BotInput> = {}): BotInput {
  return {
    channel: "WHATSAPP",
    config: { enabled: true, wording: {} },
    organisation: fill.organisation,
    contactName: fill.name,
    listed: false,
    open: true,
    messages: [inMsg("Hi, do you sell fibre?", 1)],
    recentlyReplied: false,
    now: NOW,
    ...over,
  };
}

const firstReply = `${text("greeting")}\n\n${text("company")}`;

describe("the first reply", () => {
  it("greets with the organisation's name and asks the first question on a chat channel", () => {
    const a = decideBotAction(input());
    expect(a).toEqual({ kind: "first", text: firstReply, step: "company" });
    expect(firstReply).toContain("Hello Bwalya, thank you for contacting Kafue Foods.");
  });

  it("is the greeting only on email, which gets no questions", () => {
    const a = decideBotAction(
      input({ channel: "EMAIL", messages: [inMsg("Quote please", 1, "EMAIL")] }),
    );
    expect(a).toEqual({ kind: "first", text: text("greeting"), step: null });
  });

  it("uses the organisation's own wording where it has one, the default otherwise", () => {
    const config = readBotConfig({
      qualifyBot: {
        enabled: true,
        wording: { greeting: "Muli shani {name}! {organisation} here." },
      },
    });
    const a = decideBotAction(input({ config }));
    expect(a).toMatchObject({
      kind: "first",
      text: `Muli shani Bwalya! Kafue Foods here.\n\n${text("company")}`,
    });
  });

  it.each([
    ["a channel the bot does not serve", { channel: "TENDER" as const }, "NOT_MESSAGE_CHANNEL"],
    [
      "the source has the bot off",
      { config: readBotConfig({ qualifyBot: { enabled: false } }) },
      "SWITCHED_OFF",
    ],
    ["a do-not-contact person", { listed: true }, "DO_NOT_CONTACT"],
    ["a lead no longer open", { open: false }, "NOT_OPEN"],
    [
      "a second first reply to the same person in 24 hours",
      { recentlyReplied: true },
      "RECENTLY_REPLIED",
    ],
    ["outside the reply window", { messages: [inMsg("Hi", 25 * 60)] }, "OUTSIDE_WINDOW"],
  ])("sends nothing for %s", (_label, over, reason) => {
    expect(decideBotAction(input(over))).toEqual({ kind: "none", reason });
  });

  it("does not ask questions of someone who asked for a person", () => {
    const a = decideBotAction(input({ messages: [inMsg("Can I talk to a real person?", 1)] }));
    expect(a).toEqual({ kind: "first", text: text("greeting"), step: null });
  });
});

describe("the scripted flow", () => {
  it("asks the questions one at a time, passing on each answer, then closes", () => {
    let messages: BotMessage[] = [
      inMsg("Hi", 30),
      bot(firstReply, 29),
      inMsg("Ndola Hardware Ltd", 20),
    ];
    const second = decideBotAction(input({ messages }));
    expect(second).toEqual({
      kind: "ask",
      text: text("town"),
      step: "town",
      answer: { field: "company", value: "Ndola Hardware Ltd" },
    });
    messages = [...messages, bot(text("town"), 19), inMsg("Kitwe", 10)];
    expect(decideBotAction(input({ messages }))).toMatchObject({
      kind: "ask",
      step: "service",
      answer: { field: "town", value: "Kitwe" },
    });
    messages = [...messages, bot(text("service"), 9), inMsg("Fibre to the office", 5)];
    expect(decideBotAction(input({ messages }))).toEqual({
      kind: "done",
      text: text("done"),
      answer: { field: "service", value: "Fibre to the office" },
    });
    messages = [...messages, bot(text("done"), 4), inMsg("Thanks", 1)];
    expect(decideBotAction(input({ messages }))).toEqual({ kind: "none", reason: "FINISHED" });
    expect(QUALIFY_FLOW.map((s) => s.key)).toEqual(["company", "town", "service"]);
  });

  it("stops when a rep replies on the thread", () => {
    const messages: BotMessage[] = [
      inMsg("Hi", 30),
      bot(firstReply, 29),
      { ...bot("Hello, Mwila here.", 20), sentById: "rep-1" },
      inMsg("Ndola Hardware", 10),
    ];
    expect(decideBotAction(input({ messages }))).toEqual({ kind: "none", reason: "REP_REPLIED" });
  });

  it("hands over when the person asks for a human", () => {
    const messages = [inMsg("Hi", 30), bot(firstReply, 29), inMsg("I want to speak to someone", 5)];
    expect(decideBotAction(input({ messages }))).toEqual({
      kind: "handover",
      text: text("handover"),
    });
  });

  it.each(["STOP", "stop please", "Leka", "siyani", "Lekani"])(
    "ends at once on %s, in any supported language",
    (word) => {
      const messages = [inMsg("Hi", 30), bot(firstReply, 29), inMsg(word, 5)];
      expect(decideBotAction(input({ messages }))).toEqual({ kind: "none", reason: "STOP" });
    },
  );

  it("asks an unanswered question once more after a while, then stops after two unanswered", () => {
    const waiting = [inMsg("Hi", 10 * 60), bot(firstReply, 10 * 60 - 1)];
    expect(
      decideBotAction(input({ messages: waiting.map((m) => ({ ...m, sentAt: ago(30) })) })),
    ).toEqual({
      kind: "none",
      reason: "NOTHING_NEW",
    });
    expect(decideBotAction(input({ messages: waiting }))).toEqual({
      kind: "ask",
      text: text("company"),
      step: "company",
      answer: null,
    });
    const twice = [...waiting, bot(text("company"), (NUDGE_HOURS - 1) * 60)];
    expect(decideBotAction(input({ messages: twice }))).toEqual({
      kind: "none",
      reason: "UNANSWERED",
    });
  });
});

describe("helpers", () => {
  it("reads the per-source switch: off until the source turns it on", () => {
    expect(readBotConfig({}).enabled).toBe(false);
    expect(readBotConfig(null).enabled).toBe(false);
    expect(readBotConfig({ qualifyBot: { enabled: false } }).enabled).toBe(false);
    expect(readBotConfig({ qualifyBot: { enabled: true } }).enabled).toBe(true);
  });

  it("recognises a request for a person in English, Bemba and Nyanja", () => {
    expect(asksForHuman("Can I talk to someone please")).toBe(true);
    expect(asksForHuman("Ndifuna munthu")).toBe(true);
    expect(asksForHuman("Kitwe")).toBe(false);
  });

  it("drops the name when it is unknown", () => {
    expect(botText("greeting", {}, { name: "Unknown contact", organisation: "Acme" })).toMatch(
      /^Hello, thank you for contacting Acme\./,
    );
  });

  it("fills the company only while it is unknown, and keeps where each answer came from", () => {
    const at = new Date("2026-12-08T10:00:00.000Z");
    const unknown = answerPatch(
      { field: "company", value: "Ndola Hardware" },
      { company: "Unknown company", enrichment: null },
      "Unknown company",
      at,
    );
    expect(unknown.company).toBe("Ndola Hardware");
    const known = answerPatch(
      { field: "company", value: "Other" },
      { company: "Rep typed this", enrichment: { town: { value: "Kitwe" } } },
      "Unknown company",
      at,
    );
    expect(known.company).toBeUndefined();
    expect(known.enrichment).toMatchObject({
      town: { value: "Kitwe" },
      company: { value: "Other" },
    });
  });
});
