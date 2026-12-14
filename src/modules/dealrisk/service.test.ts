import { describe, expect, it } from "vitest";

import type { Segment } from "@/modules/conversations/service";

import {
  RISK_KEYS,
  RISK_RULES,
  competitorIn,
  dayLabel,
  flagsByRep,
  namesPerson,
  participantsOf,
  planRiskSync,
  riskFlagsFor,
  riskKeyOf,
  riskType,
  statedDates,
  type RiskConversation,
  type RiskDeal,
} from "./service";

// E16-06, one block per rule in the table, from the acceptance criteria:
//  - no decision-maker on the last three conversations
//  - price raised with no follow-up in five days
//  - a competitor named
//  - a next step agreed but no task
//  - the buyer's stated date earlier than the close date
// Each flag shows the passage that caused it. Flags are dismissed with a reason, and a
// dismissed flag is not raised again (planRiskSync).

const day = (iso: string) => new Date(`${iso}T09:00:00Z`);
const NOW = day("2026-12-14");
const seg = (speaker: string | null, text: string): Segment => ({ at: null, speaker, text });

const talk = (over: Partial<RiskConversation> & { eventId: string }): RiskConversation => ({
  occurredAt: day("2026-12-01"),
  contactName: "Ruth Phiri",
  segments: [seg("Ruth", "Thank you for coming today.")],
  nextSteps: [],
  objections: [],
  people: [],
  ...over,
});

const deal = (over: Partial<RiskDeal> = {}): RiskDeal => ({
  id: "d1",
  name: "Kafue Farms fibre",
  closeDate: day("2027-06-30"),
  conversations: [],
  taskTimes: [],
  activityTimes: [],
  decisionMakers: ["Peter Banda"],
  competitors: ["Skyreach", "Zed Net"],
  ...over,
});

const only = (d: RiskDeal, rule: (typeof RISK_KEYS)[number], now = NOW) =>
  riskFlagsFor(d, now).filter((f) => f.rule === rule);

describe("the table", () => {
  it("has one rule per risk, in order, and names its insight type", () => {
    expect(RISK_RULES.map((r) => r.key)).toEqual([...RISK_KEYS]);
    expect(riskType("COMPETITOR_NAMED")).toBe("RISK_COMPETITOR_NAMED");
    expect(riskKeyOf("RISK_COMPETITOR_NAMED")).toBe("COMPETITOR_NAMED");
    expect(riskKeyOf("STALLED_DEAL")).toBeNull();
  });

  it("raises nothing on a deal with no confirmed conversations", () => {
    expect(riskFlagsFor(deal(), NOW)).toEqual([]);
  });
});

describe("no decision-maker on the last three conversations", () => {
  const three = [
    talk({ eventId: "e1", occurredAt: day("2026-11-20") }),
    talk({ eventId: "e2", occurredAt: day("2026-11-27") }),
    talk({ eventId: "e3", occurredAt: day("2026-12-04"), contactName: null }),
  ];

  it("flags it, showing who the three conversations were with", () => {
    const flags = only(deal({ conversations: three }), "NO_DECISION_MAKER");
    expect(flags).toHaveLength(1);
    expect(flags[0]).toMatchObject({
      dealId: "d1",
      title: "Kafue Farms fibre: no decision-maker in the last three conversations",
      body: "None of the last three conversations involved Peter Banda.",
      dedupeKey: "risk:NO_DECISION_MAKER:d1:e3",
    });
    expect(flags[0]!.quote).toBe(
      "4 Dec 2026: Ruth\n27 Nov 2026: Ruth Phiri, Ruth\n20 Nov 2026: Ruth Phiri, Ruth",
    );
  });

  it("says so when the committee has no economic buyer at all", () => {
    const flags = only(deal({ conversations: three, decisionMakers: [] }), "NO_DECISION_MAKER");
    expect(flags[0]!.body).toContain("no economic buyer yet");
  });

  it("does not flag when one of the three was with, heard or named the decision-maker", () => {
    const cases: Partial<RiskConversation>[] = [
      { contactName: "Peter Banda" },
      { segments: [seg("Peter", "We will decide in January.")] },
      { people: [{ name: "Mr Banda", role: "Finance Director", segment: 0 }] },
    ];
    for (const c of cases) {
      const conversations = [three[0]!, three[1]!, { ...three[2]!, ...c }];
      expect(only(deal({ conversations }), "NO_DECISION_MAKER")).toEqual([]);
    }
  });

  it("looks only at the last three, and needs three", () => {
    expect(only(deal({ conversations: three.slice(0, 2) }), "NO_DECISION_MAKER")).toEqual([]);
    // The decision-maker was on an older, fourth conversation: still a flag.
    const older = talk({
      eventId: "e0",
      occurredAt: day("2026-10-01"),
      contactName: "Peter Banda",
    });
    expect(only(deal({ conversations: [older, ...three] }), "NO_DECISION_MAKER")).toHaveLength(1);
  });

  it("matches a name said in part, never a different person", () => {
    expect(namesPerson("Mr Banda", "Peter Banda")).toBe(true);
    expect(namesPerson("Peter", "Peter Banda")).toBe(true);
    expect(namesPerson("Mary Banda", "Peter Banda")).toBe(false);
    expect(namesPerson("Me", "Peter Banda")).toBe(false);
    expect(
      participantsOf(
        talk({
          eventId: "e",
          contactName: " Ruth Phiri ",
          segments: [seg("Ruth", "Hello"), seg(null, "Hi"), seg("Me", "Hello")],
          people: [{ name: "Mr Banda", role: null, segment: 0 }],
        }),
      ),
    ).toEqual(["Ruth Phiri", "Ruth", "Me", "Mr Banda"]);
  });
});

describe("price raised with no follow-up in five days", () => {
  const priced = talk({
    eventId: "e1",
    occurredAt: day("2026-12-01"),
    segments: [
      seg("Ruth", "We like the service."),
      seg("Ruth", "The price looks high compared with last year."),
    ],
    objections: [{ text: "The price looks high", segment: 1 }],
  });

  it("flags it after five days with nothing logged or planned since, quoting the passage", () => {
    const flags = only(deal({ conversations: [priced] }), "PRICE_NO_FOLLOW_UP");
    expect(flags).toEqual([
      {
        rule: "PRICE_NO_FOLLOW_UP",
        dealId: "d1",
        title: "Kafue Farms fibre: price raised, no follow-up in 13 days",
        body: "Price came up on 1 Dec 2026 and nothing has been logged or planned on the deal since.",
        quote: "Ruth: The price looks high compared with last year.",
        dedupeKey: "risk:PRICE_NO_FOLLOW_UP:d1:e1",
      },
    ]);
  });

  it("waits the five days", () => {
    expect(
      only(deal({ conversations: [priced] }), "PRICE_NO_FOLLOW_UP", day("2026-12-05")),
    ).toEqual([]);
    expect(
      only(deal({ conversations: [priced] }), "PRICE_NO_FOLLOW_UP", day("2026-12-06")),
    ).toHaveLength(1);
  });

  it("is not a risk once a task was added or something was logged after it", () => {
    expect(
      only(deal({ conversations: [priced], taskTimes: [day("2026-12-02")] }), "PRICE_NO_FOLLOW_UP"),
    ).toEqual([]);
    expect(
      only(
        deal({ conversations: [priced], activityTimes: [day("2026-12-03")] }),
        "PRICE_NO_FOLLOW_UP",
      ),
    ).toEqual([]);
    // The conversation itself, and anything before it, is not a follow-up.
    expect(
      only(
        deal({
          conversations: [priced],
          activityTimes: [day("2026-12-01"), day("2026-11-20")],
          taskTimes: [day("2026-11-30")],
        }),
        "PRICE_NO_FOLLOW_UP",
      ),
    ).toHaveLength(1);
  });

  it("finds price in the transcript when no objection was recorded, and ignores other talk", () => {
    const noObjection = { ...priced, objections: [] };
    expect(only(deal({ conversations: [noObjection] }), "PRICE_NO_FOLLOW_UP")[0]!.quote).toBe(
      "Ruth: The price looks high compared with last year.",
    );
    expect(only(deal({ conversations: [talk({ eventId: "e2" })] }), "PRICE_NO_FOLLOW_UP")).toEqual(
      [],
    );
  });
});

describe("a competitor named", () => {
  it("flags each competitor once per conversation, quoting where it was named", () => {
    const c = talk({
      eventId: "e1",
      segments: [
        seg("Ruth", "Skyreach quoted us last week."),
        seg("Ruth", "And skyreach promised a faster install."),
        seg("Ruth", "Zed Net also called."),
      ],
    });
    const flags = only(deal({ conversations: [c] }), "COMPETITOR_NAMED");
    expect(flags.map((f) => [f.title, f.quote, f.dedupeKey])).toEqual([
      [
        "Kafue Farms fibre: Skyreach was named",
        "Ruth: Skyreach quoted us last week.",
        "risk:COMPETITOR_NAMED:d1:e1:skyreach",
      ],
      [
        "Kafue Farms fibre: Zed Net was named",
        "Ruth: Zed Net also called.",
        "risk:COMPETITOR_NAMED:d1:e1:zed net",
      ],
    ]);
  });

  it("matches the whole name only", () => {
    expect(competitorIn("We looked at Skyreach.", ["Skyreach"])).toBe("Skyreach");
    expect(competitorIn("SKYREACH, mostly", ["Skyreach"])).toBe("Skyreach");
    expect(competitorIn("The skyreaching tower", ["Skyreach"])).toBeNull();
    expect(competitorIn("Nobody else", ["Skyreach", ""])).toBeNull();
    expect(competitorIn("We use C++ (Net) tools", ["C++ (Net)"])).toBe("C++ (Net)");
  });
});

describe("a next step agreed but no task", () => {
  const agreed = talk({
    eventId: "e1",
    occurredAt: day("2026-12-10"),
    segments: [seg("Ruth", "Hello."), seg("Me", "I will send the quote on Friday.")],
    nextSteps: [{ text: "Send the quote on Friday", segment: 1, dueInDays: 2 }],
  });

  it("flags it, quoting the passage the step came from", () => {
    expect(only(deal({ conversations: [agreed] }), "NEXT_STEP_NO_TASK")).toEqual([
      {
        rule: "NEXT_STEP_NO_TASK",
        dealId: "d1",
        title: "Kafue Farms fibre: a next step was agreed, but there is no task",
        body: "Agreed on 10 Dec 2026: Send the quote on Friday. No task has been added to the deal since.",
        quote: "Me: I will send the quote on Friday.",
        dedupeKey: "risk:NEXT_STEP_NO_TASK:d1:e1",
      },
    ]);
  });

  it("is not a risk once a task was added from that day on, or when no step was agreed", () => {
    expect(
      only(deal({ conversations: [agreed], taskTimes: [day("2026-12-10")] }), "NEXT_STEP_NO_TASK"),
    ).toEqual([]);
    expect(
      only(deal({ conversations: [agreed], taskTimes: [day("2026-12-09")] }), "NEXT_STEP_NO_TASK"),
    ).toHaveLength(1);
    expect(only(deal({ conversations: [talk({ eventId: "e2" })] }), "NEXT_STEP_NO_TASK")).toEqual(
      [],
    );
  });
});

describe("the buyer's stated date earlier than the close date", () => {
  const needs = (text: string, speaker: string | null = "Ruth") =>
    talk({ eventId: "e1", occurredAt: day("2026-12-01"), segments: [seg(speaker, text)] });

  it("flags it with both dates and the passage", () => {
    const flags = only(
      deal({ conversations: [needs("We need the line in place by 15 March.")] }),
      "DATE_BEFORE_CLOSE",
    );
    expect(flags).toEqual([
      {
        rule: "DATE_BEFORE_CLOSE",
        dealId: "d1",
        title: "Kafue Farms fibre: the buyer needs it by 15 Mar 2027, before the close date",
        body: "The buyer's date is 15 Mar 2027; the deal is set to close on 30 Jun 2027.",
        quote: "Ruth: We need the line in place by 15 March.",
        dedupeKey: "risk:DATE_BEFORE_CLOSE:d1:e1",
      },
    ]);
  });

  it("is not a risk when the date is on or after the close date", () => {
    const d = deal({
      closeDate: day("2027-03-15"),
      conversations: [needs("We need the line in place by 15 March.")],
    });
    expect(only(d, "DATE_BEFORE_CLOSE")).toEqual([]);
    expect(
      only(deal({ conversations: [needs("We need it by August 2027.")] }), "DATE_BEFORE_CLOSE"),
    ).toEqual([]);
  });

  it("ignores the rep's own promises and dates nobody needs anything by", () => {
    expect(
      only(
        deal({ conversations: [needs("We need to send it by 15 March.", "Me")] }),
        "DATE_BEFORE_CLOSE",
      ),
    ).toEqual([]);
    expect(
      only(
        deal({ conversations: [needs("Our last supplier left on 15 March.")] }),
        "DATE_BEFORE_CLOSE",
      ),
    ).toEqual([]);
  });

  it("reads a stated date as the latest day it could mean", () => {
    const said = day("2026-12-01");
    const iso = (text: string) => statedDates(text, said).map((d) => d.toISOString().slice(0, 10));
    expect(iso("by 15 March")).toEqual(["2027-03-15"]);
    expect(iso("on the 3rd of January 2028")).toEqual(["2028-01-03"]);
    expect(iso("March 15th, 2027")).toEqual(["2027-03-15"]);
    expect(iso("by March")).toEqual(["2027-03-31"]);
    expect(iso("before March")).toEqual(["2027-02-28"]);
    expect(iso("before the end of March")).toEqual(["2027-03-31"]);
    expect(iso("by end of Feb 2028")).toEqual(["2028-02-29"]);
    expect(iso("in December")).toEqual(["2026-12-31"]);
    expect(iso("live by 2027-04-01")).toEqual(["2027-04-01"]);
    expect(iso("by 05/02/2027")).toEqual(["2027-02-05"]);
    expect(iso("we may decide soon")).toEqual([]);
    expect(iso("call me tomorrow")).toEqual([]);
  });
});

describe("keeping the stored flags in step", () => {
  const flag = (key: string) => ({
    rule: "COMPETITOR_NAMED" as const,
    dealId: "d1",
    title: "t",
    body: "b",
    quote: "q",
    dedupeKey: key,
  });

  it("creates new flags, clears open ones that are no longer true, and leaves dismissed ones", () => {
    const plan = planRiskSync(
      [flag("risk:a"), flag("risk:b"), flag("risk:d")],
      [
        { id: "1", dedupeKey: "risk:a", dismissed: false },
        { id: "2", dedupeKey: "risk:c", dismissed: false },
        { id: "3", dedupeKey: "risk:d", dismissed: true },
        { id: "4", dedupeKey: "risk:e", dismissed: true },
      ],
    );
    // b is new; a is kept; c is no longer true; d stays dismissed and is not raised again;
    // e stays as the record of why it was dismissed.
    expect(plan.create.map((f) => f.dedupeKey)).toEqual(["risk:b"]);
    expect(plan.remove).toEqual(["2"]);
  });

  it("raises a flag once however often the rules run", () => {
    const c = talk({ eventId: "e1", segments: [seg("Ruth", "Skyreach quoted us.")] });
    const first = riskFlagsFor(deal({ conversations: [c] }), NOW);
    const stored = first.map((f, i) => ({
      id: String(i),
      dedupeKey: f.dedupeKey,
      dismissed: false,
    }));
    expect(planRiskSync(riskFlagsFor(deal({ conversations: [c] }), NOW), stored)).toEqual({
      create: [],
      remove: [],
    });
  });
});

describe("flags by rep", () => {
  it("groups open flags by the deal's owner, the rep with the most first", () => {
    const row = (id: string, ownerId: string, ownerName: string) => ({
      id,
      rule: "COMPETITOR_NAMED" as const,
      title: `flag ${id}`,
      quote: null,
      dealId: `deal-${id}`,
      dealName: `Deal ${id}`,
      ownerId,
      ownerName,
    });
    const out = flagsByRep([
      row("1", "u1", "Bwalya"),
      row("2", "u2", "Chanda"),
      row("3", "u2", "Chanda"),
      row("4", "u3", "Agnes"),
    ]);
    expect(out.map((r) => [r.ownerName, r.flags.map((f) => f.id)])).toEqual([
      ["Chanda", ["2", "3"]],
      ["Agnes", ["4"]],
      ["Bwalya", ["1"]],
    ]);
    expect(out[0]!.flags[0]).toEqual({
      id: "2",
      rule: "COMPETITOR_NAMED",
      title: "flag 2",
      quote: null,
      dealId: "deal-2",
      dealName: "Deal 2",
    });
    expect(flagsByRep([])).toEqual([]);
  });

  it("labels a day", () => {
    expect(dayLabel(new Date("2026-12-07T23:30:00Z"))).toBe("7 Dec 2026");
  });
});
