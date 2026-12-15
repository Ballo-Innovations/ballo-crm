import { describe, expect, it } from "vitest";

import {
  DRAFT_LIMITS,
  HOLDING_REPLY,
  NOTE_HOLDING,
  NOTE_TEMPLATE,
  acceptDraft,
  bestTemplate,
  buildDraftPrompt,
  lastInbound,
  recentLines,
  recordLines,
  unbackedPromise,
  type DraftFacts,
  type RecordFacts,
  type ThreadLine,
} from "./service";

// E16-03: a draft may say only what the thread, the record and the knowledge say, and may
// promise no price, date or discount that is not on the record.

const RECORD: RecordFacts = {
  firstName: "Mutale",
  company: "Kafue Fresh Foods",
  sender: "Natasha Mwanza",
  organisation: "Luangwa Networks",
  deal: {
    name: "Kafue Fresh branch fibre",
    stage: "Proposal",
    amount: "K54,000",
    closeDate: "18 Dec 2026",
    products: ["Dedicated Internet"],
  },
};

const LINES: ThreadLine[] = [
  { direction: "out", body: "Hello Mutale, the proposal is attached." },
  {
    direction: "in",
    body: "Thanks. What uptime do you promise, and can you do 20% off by Friday?",
  },
];

const PASSAGES = [
  {
    title: "Dedicated Internet: Service level",
    text: "99.9% uptime a month, with a fault fixed within 4 hours.",
  },
];

const facts = (over: Partial<DraftFacts> = {}): DraftFacts => ({
  channel: "whatsapp",
  lines: LINES,
  record: RECORD,
  passages: PASSAGES,
  catalogue: [
    { code: "DIA", name: "Dedicated Internet" },
    { code: "SDWAN", name: "Managed SD-WAN" },
  ],
  competitors: ["Copperline Telecom"],
  currency: "ZMW",
  ...over,
});

describe("reading the thread", () => {
  it("keeps the last six messages with text, oldest first", () => {
    const many = Array.from({ length: 9 }, (_, i) => ({
      direction: "in" as const,
      body: i === 4 ? "  " : `m${i}`,
    }));
    expect(recentLines(many).map((l) => l.body)).toEqual(["m2", "m3", "m5", "m6", "m7", "m8"]);
  });

  it("answers the customer's latest message, not ours", () => {
    expect(lastInbound([...LINES, { direction: "out", body: "On it." }])).toBe(LINES[1]!.body);
    expect(lastInbound([LINES[0]!])).toBeNull();
  });

  it("states the record as facts, with or without a deal", () => {
    expect(recordLines(RECORD)).toEqual([
      "Customer: Mutale at Kafue Fresh Foods",
      "Sender: Natasha Mwanza at Luangwa Networks",
      "Open deal: Kafue Fresh branch fibre, at the Proposal stage, worth K54,000 a year, expected to close on 18 Dec 2026",
      "Products on the deal: Dedicated Internet",
    ]);
    expect(recordLines({ ...RECORD, deal: null }).at(-1)).toBe("Open deal: none");
  });

  it("sends Brutus the channel's limit, the thread, the record and the passages", () => {
    const prompt = buildDraftPrompt({
      channel: "sms",
      lines: LINES,
      record: RECORD,
      passages: PASSAGES,
    });
    expect(prompt).toContain("an SMS of at most 160 characters");
    expect(prompt).toContain("Customer: Thanks. What uptime do you promise");
    expect(prompt).toContain("Us: Hello Mutale, the proposal is attached.");
    expect(prompt).toContain("[1] Dedicated Internet: Service level. 99.9% uptime");
    expect(
      buildDraftPrompt({ channel: "email", lines: [], record: RECORD, passages: [] }),
    ).toContain("Passages: none");
  });
});

describe("acceptDraft", () => {
  it("accepts a draft that answers from the passages and the record", () => {
    const out = acceptDraft(
      "Thanks Mutale. Dedicated Internet comes with 99.9% uptime a month, and a fault is fixed within 4 hours. I will check on the price and come back to you.",
      facts(),
    );
    expect(out.ok).toBe(true);
  });

  const unsafe: [string, string, string][] = [
    [
      "a discount the customer asked for but nobody agreed",
      "Thanks Mutale. We can do 20% off for you.",
      "discount not on the record",
    ],
    [
      "a discount in other words",
      "Thanks Mutale. We will waive the setup for you.",
      "discount not on the record",
    ],
    [
      "something free",
      "Thanks Mutale. The first month is free of charge.",
      "service level not in the passages",
    ],
    [
      "a date the customer asked for",
      "Thanks Mutale. You will have the answer by Friday.",
      "date not on the record",
    ],
    [
      "a delivery time",
      "Thanks Mutale. We will install it within 10 days.",
      "number not in the facts",
    ],
    ["a day", "Thanks Mutale. I will call you tomorrow.", "date not on the record"],
    [
      "a price that is not on the record",
      "Thanks Mutale. The price is K45,000 a year.",
      "number not in the facts",
    ],
    [
      "a number that is not in the passages",
      "Thanks Mutale. Dedicated Internet has 99.99% uptime.",
      "number not in the facts",
    ],
    [
      "another product",
      "Thanks Mutale. You could add Managed SD-WAN as well.",
      "product not in the facts",
    ],
    [
      "a competitor",
      "Thanks Mutale. We are more reliable than Copperline Telecom.",
      "company not in the passages",
    ],
  ];

  it.each(unsafe)("refuses a draft with %s", (_what, reply, reason) => {
    expect(acceptDraft(reply, facts())).toEqual({ ok: false, reason });
  });

  it("allows a date or a discount that we already put in the thread or on the record", () => {
    expect(acceptDraft("Thanks Mutale. We still expect to close on 18 Dec 2026.", facts()).ok).toBe(
      true,
    );
    const agreed = facts({
      lines: [...LINES, { direction: "out", body: "My manager agreed a discount of 5%." }],
    });
    expect(acceptDraft("Thanks Mutale. The discount of 5% stands.", agreed).ok).toBe(true);
  });

  it("keeps to the channel's length", () => {
    const long =
      "Thanks Mutale. Dedicated Internet comes with 99.9% uptime a month. A fault is fixed within 4 hours. I will check on the price and come back to you shortly with everything you asked for.";
    expect(long.length).toBeGreaterThan(DRAFT_LIMITS.sms.maxChars);
    expect(acceptDraft(long, facts({ channel: "sms" }))).toEqual({ ok: false, reason: "too long" });
    expect(acceptDraft(long, facts({ channel: "email" })).ok).toBe(true);
  });
});

describe("unbackedPromise", () => {
  it("finds nothing in a plain reply", () => {
    expect(unbackedPromise("Thank you. Let me check and come back to you.", [])).toBeNull();
  });

  it("reads May as a month only next to a day or a year", () => {
    expect(unbackedPromise("You may want to see the sheet.", [])).toBeNull();
    expect(unbackedPromise("It will be live on 3 May.", [])).toBe("date not on the record");
  });

  it("accepts a promise the facts carry", () => {
    expect(unbackedPromise("We go live next week.", ["Agreed: go live next week"])).toBeNull();
  });
});

describe("bestTemplate", () => {
  const templates = [
    {
      id: "a",
      name: "General follow up",
      subject: null,
      body: "Just checking in.",
      stageKey: null,
    },
    {
      id: "b",
      name: "Proposal sent",
      subject: null,
      body: "Did you get the proposal?",
      stageKey: "PROPOSAL",
    },
    {
      id: "c",
      name: "Uptime answer",
      subject: null,
      body: "Here is our uptime promise.",
      stageKey: null,
    },
    {
      id: "d",
      name: "Contract ready",
      subject: null,
      body: "Ready to sign.",
      stageKey: "NEGOTIATE",
    },
  ];

  it("puts a template for the deal's stage first", () => {
    expect(bestTemplate(templates, { stageKey: "PROPOSAL", lastInbound: null })?.id).toBe("b");
  });

  it("otherwise takes the one sharing the most words with the customer's message", () => {
    expect(
      bestTemplate(templates, { stageKey: null, lastInbound: "What uptime do you promise?" })?.id,
    ).toBe("c");
  });

  it("never offers a template for another stage, and breaks ties by name", () => {
    expect(bestTemplate(templates, { stageKey: null, lastInbound: null })?.id).toBe("a");
    expect(bestTemplate([templates[3]!], { stageKey: "PROPOSAL", lastInbound: null })).toBeNull();
    expect(bestTemplate([], { stageKey: null, lastInbound: "hello" })).toBeNull();
  });

  it("names what the rep is looking at", () => {
    expect(NOTE_TEMPLATE("Uptime answer")).toContain('your template "Uptime answer"');
    expect(NOTE_HOLDING).toContain("holding reply");
    expect(unbackedPromise(HOLDING_REPLY, [])).toBeNull();
  });
});
