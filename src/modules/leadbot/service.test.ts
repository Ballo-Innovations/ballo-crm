import { LeadChannel } from "@prisma/client";
import { describe, expect, it } from "vitest";

import {
  BOT_OFF,
  FLOW,
  HANDOVER_RULES,
  MAX_MISSES,
  NO_MARK,
  WORDS,
  askOf,
  asksForHuman,
  botSettingsSchema,
  cleanAnswer,
  decideMove,
  fill,
  handoverSummary,
  handoverTrigger,
  isQuestion,
  looksLikeAnswer,
  nextQuestion,
  passesQualifyRule,
  pickedSlot,
  readBotSettings,
  readConversation,
  readMark,
  slotLines,
  sourceStats,
  withinWindow,
  type BotMark,
  type Conversation,
  type MoveInput,
} from "./service";

// E13-16 and E16-04, from their acceptance criteria:
//  - a first reply and three questions, one at a time, each answer kept (flow rules)
//  - the bot stops on STOP, once a rep has replied, outside the reply window, and never greets
//    the same person twice in a day (stop rules)
//  - the agent says it is automated, hands over on a request for a person, price beyond the
//    list, contracts and complaints, and after two questions it cannot ground (hand-over rules)
//  - a qualified lead is offered a meeting; a lead below the rule is not (qualify rule)
//  - handled, handed over and booked are counted per source (counts)

const NONE = { company: false, town: false, service: false };
const ALL = { company: true, town: true, service: true };
const FRESH: Conversation = { started: false, repReplied: false, mark: NO_MARK };
const asked = (key: BotMark["asked"], extra: Partial<BotMark> = {}): Conversation => ({
  started: true,
  repReplied: false,
  mark: { ...NO_MARK, asked: key, ...extra },
});

const input = (over: Partial<MoveInput> = {}): MoveInput => ({
  settings: { mode: "qualify", greeting: "" },
  killed: false,
  channel: LeadChannel.WHATSAPP,
  inbound: "Hello",
  conversation: FRESH,
  known: NONE,
  windowOpen: true,
  greetedRecently: false,
  ...over,
});
const agent = (over: Partial<MoveInput> = {}) =>
  input({ settings: { mode: "agent", greeting: "" }, ...over });

describe("settings", () => {
  it("reads the bot settings kept under `bot`, and is off when there are none or they are wrong", () => {
    expect(readBotSettings({ bot: { mode: "agent", greeting: " Hi " } })).toEqual({
      mode: "agent",
      greeting: "Hi",
    });
    expect(readBotSettings({ pageId: "1" })).toEqual(BOT_OFF);
    expect(readBotSettings(null)).toEqual(BOT_OFF);
    expect(readBotSettings("x")).toEqual(BOT_OFF);
    expect(readBotSettings({ bot: { mode: "shout" } })).toEqual(BOT_OFF);
  });

  it("refuses a first reply that is too long", () => {
    expect(
      botSettingsSchema.safeParse({ mode: "qualify", greeting: "x".repeat(401) }).success,
    ).toBe(false);
  });
});

describe("wording", () => {
  it("every reply the bot opens or closes with says it is automated", () => {
    for (const text of [
      WORDS.greeting,
      WORDS.human,
      WORDS.handover,
      WORDS.noAnswer,
      WORDS.booked,
    ]) {
      expect(text).toContain("automated assistant");
    }
  });

  it("fills the organisation and the slot, and leaves other braces alone", () => {
    expect(
      fill("Hi from {organisation} at {slot} {x}", { organisation: "Luangwa", slot: "9" }),
    ).toBe("Hi from Luangwa at 9 {x}");
    expect(fill("Hi from {organisation}{slot}", { organisation: "  " })).toBe("Hi from our team");
  });

  it("asks three questions in order and skips the ones already answered", () => {
    expect(FLOW.map((f) => f.key)).toEqual(["company", "town", "service"]);
    expect(nextQuestion(NONE)).toBe("company");
    expect(nextQuestion({ ...NONE, company: true })).toBe("town");
    expect(nextQuestion({ company: true, town: false, service: true })).toBe("town");
    expect(nextQuestion(ALL)).toBeNull();
    expect(askOf("service")).toBe("Which service do you need?");
  });

  it("numbers the offered times", () => {
    expect(slotLines(["Monday, 09:00", "Monday, 10:00"])).toBe(
      "1. Monday, 09:00\n2. Monday, 10:00",
    );
  });
});

describe("reading a message", () => {
  it("knows a request for a person in English, Bemba and Nyanja", () => {
    for (const text of [
      "Can I talk to a person?",
      "I want a HUMAN",
      "please call me",
      "Ndefwaya umuntu",
      "Ndifuna munthu",
      "Get me a representative.",
    ]) {
      expect(asksForHuman(text), text).toBe(true);
    }
  });

  it("does not take an ordinary answer for a request for a person", () => {
    expect(asksForHuman("Someone told me about your fibre")).toBe(false);
    expect(asksForHuman("We are a humanitarian agency")).toBe(false);
    expect(asksForHuman("Lusaka")).toBe(false);
  });

  it("finds the hand-over rule a message raises, complaints first", () => {
    expect(handoverTrigger("My line has been down for a week")).toBe("COMPLAINT");
    expect(handoverTrigger("I want a refund and I will cancel")).toBe("COMPLAINT");
    expect(handoverTrigger("What is the notice period?")).toBe("CONTRACT");
    expect(handoverTrigger("Can you do a discount?")).toBe("PRICE");
    expect(handoverTrigger("Please send a quotation")).toBe("PRICE");
    expect(handoverTrigger("How much for 20 sites?")).toBe("PRICE");
    expect(handoverTrigger("How much is Metro Fibre?")).toBeNull();
    expect(handoverTrigger("Kitwe")).toBeNull();
    expect(HANDOVER_RULES.map((r) => r.reason)).toEqual(["COMPLAINT", "CONTRACT", "PRICE"]);
  });

  it("tells a question from an answer", () => {
    expect(isQuestion("Do you cover Chipata")).toBe(true);
    expect(isQuestion("what speeds are there")).toBe(true);
    expect(isQuestion("Chipata?")).toBe(true);
    expect(isQuestion("Chipata")).toBe(false);
    expect(looksLikeAnswer("Chipata")).toBe(true);
    expect(looksLikeAnswer("ok")).toBe(true);
    expect(looksLikeAnswer("?")).toBe(false);
    expect(looksLikeAnswer("k")).toBe(false);
    expect(looksLikeAnswer("Where are you based?")).toBe(false);
  });

  it("keeps an answer as one trimmed line", () => {
    expect(cleanAnswer("  Kafue \n Farms  ")).toBe("Kafue Farms");
    expect(cleanAnswer("x".repeat(300))).toHaveLength(120);
  });

  it("reads which offered time was picked", () => {
    expect(pickedSlot("2", 3)).toBe(1);
    expect(pickedSlot("Option 1 please", 3)).toBe(0);
    expect(pickedSlot("the second one", 3)).toBe(1);
    expect(pickedSlot("third", 3)).toBe(2);
    expect(pickedSlot("3", 2)).toBeNull();
    expect(pickedSlot("NONE", 3)).toBeNull();
    expect(pickedSlot("0", 3)).toBeNull();
  });
});

describe("the conversation so far", () => {
  it("reads the mark off a bot message, and drops what is not a mark", () => {
    expect(readMark(null)).toBeNull();
    expect(readMark({ sources: [] })).toBeNull();
    expect(readMark({ bot: "x" })).toBeNull();
    expect(
      readMark({
        bot: {
          asked: "slots",
          misses: 1,
          ungrounded: 1,
          closed: true,
          slots: [{ startsAt: "2026-12-14T07:00:00.000Z", hostId: "u1" }, { startsAt: 4 }, null],
        },
      }),
    ).toEqual({
      asked: "slots",
      misses: 1,
      ungrounded: 1,
      closed: true,
      slots: [{ startsAt: "2026-12-14T07:00:00.000Z", hostId: "u1" }],
    });
    expect(readMark({ bot: { asked: "colour", misses: "2", slots: "no" } })).toEqual(NO_MARK);
  });

  it("takes the last bot mark, and sees a rep's reply", () => {
    const turns = [
      { direction: "IN" as const, automated: false, meta: null },
      { direction: "OUT" as const, automated: true, meta: { bot: { asked: "company" } } },
      { direction: "IN" as const, automated: false, meta: null },
      { direction: "OUT" as const, automated: true, meta: { bot: { asked: "town", misses: 1 } } },
    ];
    expect(readConversation(turns)).toEqual({
      started: true,
      repReplied: false,
      mark: { ...NO_MARK, asked: "town", misses: 1 },
    });
    expect(
      readConversation([...turns, { direction: "OUT", automated: false, meta: null }]).repReplied,
    ).toBe(true);
    expect(readConversation([])).toEqual(FRESH);
    // A bot message with no mark still counts as started.
    expect(readConversation([{ direction: "OUT", automated: true, meta: null }])).toEqual({
      started: true,
      repReplied: false,
      mark: NO_MARK,
    });
  });

  it("keeps the Meta channels to a day and leaves SMS and email open", () => {
    const at = new Date("2026-12-14T08:00:00Z");
    const later = (hours: number) => new Date(at.getTime() + hours * 3_600_000);
    expect(withinWindow(LeadChannel.WHATSAPP, at, later(23))).toBe(true);
    expect(withinWindow(LeadChannel.WHATSAPP, at, later(25))).toBe(false);
    expect(withinWindow(LeadChannel.FACEBOOK, at, later(25))).toBe(false);
    expect(withinWindow(LeadChannel.INSTAGRAM, at, later(25))).toBe(false);
    expect(withinWindow(LeadChannel.SMS, at, later(72))).toBe(true);
    expect(withinWindow(LeadChannel.EMAIL, at, later(72))).toBe(true);
  });
});

describe("stop rules (both modes)", () => {
  it("says nothing when the source's bot is off", () => {
    expect(decideMove(input({ settings: BOT_OFF }))).toEqual({ kind: "SILENT", reason: "OFF" });
  });

  it("the kill switch silences the agent and leaves the three questions running", () => {
    expect(decideMove(agent({ killed: true }))).toEqual({ kind: "SILENT", reason: "KILLED" });
    expect(decideMove(input({ killed: true })).kind).toBe("GREET");
  });

  it("does not reply on a channel that is not a message channel", () => {
    expect(decideMove(input({ channel: LeadChannel.WEB_FORM }))).toEqual({
      kind: "SILENT",
      reason: "NOT_A_MESSAGE_CHANNEL",
    });
  });

  it("stops on STOP, after a rep has replied, once closed and outside the reply window", () => {
    expect(decideMove(input({ inbound: "STOP" }))).toEqual({ kind: "SILENT", reason: "STOP" });
    expect(
      decideMove(input({ conversation: { ...asked("town"), repReplied: true }, inbound: "Kitwe" })),
    ).toEqual({ kind: "SILENT", reason: "REP_REPLIED" });
    expect(
      decideMove(input({ conversation: asked(null, { closed: true }), inbound: "Thanks" })),
    ).toEqual({ kind: "SILENT", reason: "CLOSED" });
    expect(decideMove(input({ windowOpen: false }))).toEqual({ kind: "SILENT", reason: "WINDOW" });
  });

  it("does not send a second first reply to the same person inside a day", () => {
    expect(decideMove(input({ greetedRecently: true }))).toEqual({
      kind: "SILENT",
      reason: "RECENT",
    });
    // A conversation already under way is not a first reply.
    expect(
      decideMove(input({ greetedRecently: true, conversation: asked("town"), inbound: "Kitwe" }))
        .kind,
    ).toBe("ASK");
  });
});

describe("the three questions (qualify mode)", () => {
  it("greets with the first unanswered question on a chat channel", () => {
    expect(decideMove(input())).toEqual({ kind: "GREET", ask: "company" });
    expect(decideMove(input({ known: { ...NONE, company: true } }))).toEqual({
      kind: "GREET",
      ask: "town",
    });
    expect(decideMove(input({ known: ALL }))).toEqual({ kind: "GREET", ask: null });
  });

  it("sends email the first reply only", () => {
    expect(decideMove(input({ channel: LeadChannel.EMAIL }))).toEqual({ kind: "GREET", ask: null });
    expect(
      decideMove(
        input({ channel: LeadChannel.EMAIL, conversation: asked(null), inbound: "More detail" }),
      ),
    ).toEqual({ kind: "SILENT", reason: "NOTHING_TO_SAY" });
  });

  it("keeps each answer and asks the next question, one at a time", () => {
    expect(decideMove(input({ conversation: asked("company"), inbound: " Kafue Farms " }))).toEqual(
      {
        kind: "ASK",
        fill: { key: "company", value: "Kafue Farms" },
        ask: "town",
        retry: false,
        misses: 0,
      },
    );
    expect(
      decideMove(
        input({
          conversation: asked("town"),
          known: { ...NONE, company: true },
          inbound: "Kafue",
        }),
      ),
    ).toMatchObject({ kind: "ASK", fill: { key: "town", value: "Kafue" }, ask: "service" });
  });

  it("thanks the person and stops after the last answer", () => {
    expect(
      decideMove(
        input({
          conversation: asked("service"),
          known: { company: true, town: true, service: false },
          inbound: "Fibre for the office",
        }),
      ),
    ).toEqual({ kind: "DONE", fill: { key: "service", value: "Fibre for the office" } });
  });

  it("asks once more when the reply is not an answer, then gives up", () => {
    expect(decideMove(input({ conversation: asked("town"), inbound: "?" }))).toEqual({
      kind: "ASK",
      fill: null,
      ask: "town",
      retry: true,
      misses: 1,
    });
    expect(
      decideMove(
        input({ conversation: asked("town", { misses: MAX_MISSES - 1 }), inbound: "Why?" }),
      ),
    ).toEqual({ kind: "GIVE_UP" });
  });

  it("passes a request for a person on, and ignores the agent's rules", () => {
    expect(
      decideMove(input({ conversation: asked("town"), inbound: "Can I speak to someone real" })),
    ).toEqual({ kind: "HANDOVER", reason: "HUMAN_ASKED", fill: null });
    // A discount is just an answer to the qualify bot; only the agent hands it over.
    expect(decideMove(input({ conversation: asked("service"), inbound: "A discount" })).kind).toBe(
      "ASK",
    );
  });

  it("says nothing when it has asked nothing", () => {
    expect(decideMove(input({ conversation: asked(null), inbound: "Hello again" }))).toEqual({
      kind: "SILENT",
      reason: "NOTHING_TO_SAY",
    });
  });
});

describe("the agent", () => {
  it("answers a first message that is a question, and greets otherwise", () => {
    expect(decideMove(agent({ inbound: "Do you have fibre in Chipata?" }))).toEqual({
      kind: "ANSWER",
    });
    expect(decideMove(agent({ inbound: "Hello" }))).toEqual({ kind: "GREET", ask: "company" });
    // Email gets the first reply, not an answer.
    expect(
      decideMove(agent({ channel: LeadChannel.EMAIL, inbound: "Do you have fibre in Chipata?" })),
    ).toEqual({ kind: "GREET", ask: null });
  });

  it("hands over on a complaint, a contract question and a price beyond the list, at any point", () => {
    expect(decideMove(agent({ inbound: "Your service is terrible" }))).toEqual({
      kind: "HANDOVER",
      reason: "COMPLAINT",
      fill: null,
    });
    expect(
      decideMove(agent({ conversation: asked("town"), inbound: "Can I cancel the contract?" })),
    ).toMatchObject({ kind: "HANDOVER", reason: "CONTRACT" });
    expect(
      decideMove(agent({ conversation: asked("slots"), inbound: "Is there a discount?" })),
    ).toMatchObject({ kind: "HANDOVER", reason: "PRICE" });
    expect(decideMove(agent({ inbound: "I need a human" }))).toMatchObject({
      kind: "HANDOVER",
      reason: "HUMAN_ASKED",
    });
  });

  it("answers a question asked in the middle of the flow", () => {
    expect(
      decideMove(agent({ conversation: asked("town"), inbound: "What speeds do you have?" })),
    ).toEqual({ kind: "ANSWER" });
  });

  it("checks the qualify rule after the last answer", () => {
    expect(
      decideMove(
        agent({
          conversation: asked("service"),
          known: { company: true, town: true, service: false },
          inbound: "Fibre",
        }),
      ),
    ).toEqual({ kind: "QUALIFY", fill: { key: "service", value: "Fibre" } });
  });

  it("books the time the person picks, answers a question, and hands over otherwise", () => {
    const slots = [
      { startsAt: "2026-12-14T07:00:00.000Z", hostId: "u1" },
      { startsAt: "2026-12-14T08:00:00.000Z", hostId: "u1" },
    ];
    const offered = asked("slots", { slots });
    expect(decideMove(agent({ conversation: offered, known: ALL, inbound: "2" }))).toEqual({
      kind: "BOOK",
      slot: slots[1],
    });
    expect(
      decideMove(agent({ conversation: offered, known: ALL, inbound: "Where is your office?" })),
    ).toEqual({ kind: "ANSWER" });
    expect(decideMove(agent({ conversation: offered, known: ALL, inbound: "NONE" }))).toEqual({
      kind: "HANDOVER",
      reason: "QUALIFIED",
      fill: null,
    });
  });

  it("hands over instead of giving up when the person does not answer twice", () => {
    expect(
      decideMove(agent({ conversation: asked("town", { misses: MAX_MISSES - 1 }), inbound: "." })),
    ).toEqual({ kind: "HANDOVER", reason: "QUALIFIED", fill: null });
  });
});

describe("qualify rule", () => {
  const facts = { known: ALL, fitScore: null, threshold: 70, notSales: false };

  it("offers a meeting when every question is answered and the score clears the threshold", () => {
    expect(passesQualifyRule(facts)).toBe(true);
    expect(passesQualifyRule({ ...facts, fitScore: 70 })).toBe(true);
    expect(passesQualifyRule({ ...facts, fitScore: 69 })).toBe(false);
  });

  it("does not offer one with a question open or when triage says it is not a sales enquiry", () => {
    expect(passesQualifyRule({ ...facts, known: { ...ALL, town: false } })).toBe(false);
    expect(passesQualifyRule({ ...facts, notSales: true })).toBe(false);
  });
});

describe("hand-over summary", () => {
  it("gives the reason, the answers, what they asked and their last message", () => {
    const summary = handoverSummary({
      reason: "PRICE",
      answers: { company: "Kafue Farms", service: "Fibre" },
      turns: [
        { direction: "IN", automated: false, body: "Hello" },
        { direction: "OUT", automated: true, body: "Which company?" },
        { direction: "IN", automated: false, body: "Do you cover Kafue?" },
        { direction: "IN", automated: false, body: "Can we get a discount?" },
      ],
    });
    expect(summary).toBe(
      [
        "Reason: Asked about price beyond the list price.",
        "Company: Kafue Farms",
        "Service: Fibre",
        "They asked:",
        "- Do you cover Kafue?",
        "- Can we get a discount?",
        "Last message: Can we get a discount?",
      ].join("\n"),
    );
  });

  it("names the meeting, and stays short with nothing to add", () => {
    expect(
      handoverSummary({ reason: "BOOKED", answers: {}, turns: [], slot: "Monday, 09:00" }),
    ).toBe("Reason: Qualified and booked a meeting.\nMeeting: Monday, 09:00");
  });
});

describe("counts per source", () => {
  it("counts each conversation once: handled, handed over and booked", () => {
    const stats = sourceStats(
      [
        { sourceKey: "whatsapp", leadId: "a" },
        { sourceKey: "whatsapp", leadId: "a" },
        { sourceKey: "whatsapp", leadId: "b" },
        { sourceKey: "sms", leadId: "c" },
        { sourceKey: null, leadId: "d" },
      ],
      [
        { sourceKey: "whatsapp", leadId: "a", reason: "BOOKED" },
        { sourceKey: "whatsapp", leadId: "b", reason: "PRICE" },
        { sourceKey: "whatsapp", leadId: "b", reason: "HUMAN_ASKED" },
        { sourceKey: "facebook-messenger", leadId: "e", reason: "COMPLAINT" },
      ],
    );
    expect(stats).toEqual([
      { sourceKey: "whatsapp", label: "WhatsApp", handled: 2, handedOver: 1, booked: 1 },
      { sourceKey: "facebook-messenger", label: "Messenger", handled: 1, handedOver: 1, booked: 0 },
      { sourceKey: "other", label: "other", handled: 1, handedOver: 0, booked: 0 },
      { sourceKey: "sms", label: "SMS", handled: 1, handedOver: 0, booked: 0 },
    ]);
    expect(sourceStats([], [])).toEqual([]);
  });
});
