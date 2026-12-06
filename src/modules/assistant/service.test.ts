import { describe, expect, it } from "vitest";

import {
  defineAnswer,
  accountAnswer,
  accountHref,
  contractHref,
  dealHref,
  detectIntent,
  findNamed,
  focusAnswer,
  gradeName,
  greetingAnswer,
  helpAnswer,
  mentionedStage,
  noAccessAnswer,
  noAccountAnswer,
  noDealAnswer,
  normalise,
  renewalsAnswer,
  scoreAnswer,
  smallTalkAnswer,
  stagesAnswer,
  unknownAnswer,
  whichDealAnswer,
} from "./service";
import type { PageContext } from "./types";

const PIPELINE: PageContext = { path: "/pipeline", openId: null };
const ACCOUNT_OPEN: PageContext = { path: "/accounts", openId: "acc1" };

/** Every number written in a text, so a reply can be checked against its facts. */
const numbers = (text: string) => (text.match(/\d+(?:\.\d+)?/g) ?? []).map(Number);

describe("detectIntent", () => {
  it.each([
    ["Hi Brutus", "greeting"],
    ["hello", "greeting"],
    ["Which deals need attention?", "focus"],
    ["What should I work on today?", "focus"],
    ["Which deals close this month?", "focus"],
    ["Why is this deal Bronze?", "score"],
    ["How do I improve the score of Mopani Data Centre?", "score"],
    ["Summarise this stage", "stages"],
    ["How many deals are in Negotiate?", "stages"],
    ["Summarise my pipeline", "stages"],
    ["Which contracts are up for renewal?", "renewals"],
    ["What is expiring soon", "renewals"],
    ["Tell me about Zamtel", "account"],
    ["What can you do?", "help"],
    ["so what can we talk about?", "help"],
    ["What can I ask you?", "help"],
    ["asdf qwerty", "unknown"],
    ["how is the weather?", "account"],
    ["tell me a joke", "unknown"],
    ["How are you?", "smalltalk"],
    ["thanks", "smalltalk"],
    ["Who are you?", "smalltalk"],
    ["ok", "smalltalk"],
    ["bye", "smalltalk"],
  ])("%s -> %s", (q, kind) => {
    expect(detectIntent(q, PIPELINE).kind).toBe(kind);
  });

  it("a summary asked with an account open is about that account", () => {
    expect(detectIntent("Summarise this", ACCOUNT_OPEN).kind).toBe("account");
    expect(detectIntent("Summarise my pipeline", ACCOUNT_OPEN).kind).toBe("stages");
  });
});

describe("detectIntent: soft and small-talk details", () => {
  it("'how is ...' is an account question only if a record turns out to be named", () => {
    expect(detectIntent("how is the weather?", PIPELINE)).toEqual({ kind: "account", soft: true });
    expect(detectIntent("Tell me about Zamtel", PIPELINE)).toEqual({
      kind: "account",
      soft: false,
    });
  });
  it("says which small talk it is", () => {
    expect(detectIntent("How are you doing?", PIPELINE)).toEqual({
      kind: "smalltalk",
      topic: "howareyou",
    });
    expect(detectIntent("thank you brutus", PIPELINE)).toEqual({
      kind: "smalltalk",
      topic: "thanks",
    });
    expect(detectIntent("who are you", PIPELINE)).toEqual({ kind: "smalltalk", topic: "who" });
    expect(detectIntent("cool", PIPELINE)).toEqual({ kind: "smalltalk", topic: "ack" });
    expect(detectIntent("goodbye", PIPELINE)).toEqual({ kind: "smalltalk", topic: "bye" });
  });
});

describe("small talk and unknown answers", () => {
  it("answers small talk briefly, with no numbers, and offers questions", () => {
    for (const topic of ["howareyou", "thanks", "who", "ack", "bye"] as const) {
      const a = smallTalkAnswer(topic);
      expect(a.text.length).toBeLessThan(160);
      expect(numbers(a.text)).toEqual([]);
      expect(a.followUps.length).toBeGreaterThan(0);
    }
    expect(smallTalkAnswer("who").text).toMatch(/^I'm Brutus/);
  });
  it("says plainly when a question is outside the records, without the full help text", () => {
    const a = unknownAnswer();
    expect(a.text).toMatch(/outside what I can see/);
    expect(a.text).not.toBe(helpAnswer().text);
    expect(a.followUps.length).toBeGreaterThan(0);
  });
  it("keeps the help reply short", () => {
    expect(helpAnswer().text.length).toBeLessThan(200);
  });
});

describe("findNamed", () => {
  const items = [
    { id: "1", name: "Copperbelt" },
    { id: "2", name: "Copperbelt Energy" },
    { id: "3", name: "Zamtel" },
  ];
  it("matches whole names as words, longest first", () => {
    expect(findNamed("why is copperbelt energy's deal bronze", items).map((i) => i.id)).toEqual([
      "2",
      "1",
    ]);
    expect(findNamed("Tell me about ZAMTEL.", items).map((i) => i.id)).toEqual(["3"]);
  });
  it("does not match part of a word", () => {
    expect(findNamed("zamtelco", items)).toEqual([]);
  });
});

describe("mentionedStage", () => {
  const labels = { QUALIFY: "Qualify", NEGOTIATE: "Negotiation" } as const;
  it("finds a stage by the organisation's label or its key", () => {
    expect(mentionedStage("deals in negotiation", labels)).toBe("NEGOTIATE");
    expect(mentionedStage("what is in negotiate", labels)).toBe("NEGOTIATE");
    expect(mentionedStage("my pipeline", labels)).toBeNull();
  });
});

describe("answers", () => {
  it("greets by first name and offers questions", () => {
    const a = greetingAnswer("Chanda");
    expect(a.text).toMatch(/^Hi Chanda\./);
    expect(a.followUps.length).toBeGreaterThan(0);
  });

  it("the Focus List answer links each deal and says why", () => {
    const a = focusAnswer([
      {
        id: "d1",
        name: "Core upgrade",
        account: "Zamtel",
        grade: "GOLD",
        score: 62,
        reason: "Closes in 5 days.",
      },
    ]);
    expect(a.links).toEqual([
      {
        label: "Core upgrade",
        detail: "Zamtel, Gold 62. Closes in 5 days.",
        href: "/pipeline?open=d1",
      },
    ]);
    expect(a.followUps[0]).toBe("Why is Core upgrade Gold?");
    expect(focusAnswer([]).links).toEqual([]);
  });

  it("the score answer uses only the explanation's numbers", () => {
    const a = scoreAnswer({
      id: "d1",
      name: "Core upgrade",
      grade: "BRONZE",
      score: 31,
      stage: "Discover",
      start: 40,
      worst: "committee coverage",
      others: 2,
      gradeNote: "9 points to Silver",
      actions: [{ label: "Add a technical stakeholder", gain: 6 }],
    });
    expect(a.text).toBe(
      "Core upgrade is Bronze at 31 out of 100. It is in Discover, which starts it at 40. It loses most on committee coverage and 2 other factors. 9 points to Silver. To raise it: add a technical stakeholder (+6).",
    );
    expect(new Set(numbers(a.text))).toEqual(new Set([31, 100, 40, 2, 9, 6]));
    expect(a.links[0]!.href).toBe("/pipeline?open=d1&tab=score");
  });

  it("asks which deal when an account has several", () => {
    const a = whichDealAnswer("Zamtel", [
      { id: "a", name: "Core", grade: "GOLD", score: 60 },
      { id: "b", name: "Edge", grade: "BRONZE", score: 20 },
    ]);
    expect(a.text).toBe("Zamtel has 2 open deals. Which one do you mean?");
    expect(a.links).toHaveLength(2);
  });

  const rows = [
    { stage: "QUALIFY", label: "Qualify", count: 2, amount: 100_000_00, weighted: 10_000_00 },
    { stage: "NEGOTIATE", label: "Negotiate", count: 1, amount: 500_000_00, weighted: 400_000_00 },
    { stage: "PROPOSE", label: "Propose", count: 0, amount: 0, weighted: 0 },
  ] as const;

  it("summarises the pipeline by stage, leaving out empty stages", () => {
    const a = stagesAnswer(rows, [], null);
    expect(a.text).toBe(
      "You have 3 open deals worth K600K, K410K weighted.\nQualify: 2 deals, K100K\nNegotiate: 1 deal, K500K",
    );
  });

  it("summarises one stage, or says it is empty", () => {
    expect(stagesAnswer(rows, [], "NEGOTIATE").text).toBe(
      "Negotiate has 1 open deal worth K500K, K400K weighted.",
    );
    expect(stagesAnswer(rows, [], "PROPOSE").text).toBe("There are no open deals in Propose.");
    expect(stagesAnswer([], [], null).text).toMatch(/no open deals/);
  });

  it("describes an account and links it", () => {
    const a = accountAnswer(
      {
        id: "acc1",
        name: "Zamtel",
        sector: "Telecoms",
        city: "Lusaka",
        owner: "Mwila Banda",
        arr: 1_200_000_00,
        pipeline: 300_000_00,
        weightedPipeline: 90_000_00,
        openDeals: 2,
        engagementScore: 64,
        healthScore: 0.81,
      },
      [{ id: "d1", name: "Core", grade: "GOLD", score: 60 }],
    );
    expect(a.text).toBe(
      "Zamtel (Telecoms, Lusaka) is owned by Mwila Banda. It brings in K1.2M a year and has 2 open deals worth K300K (K90K weighted). Engagement is 64 out of 100 and health 81%.",
    );
    expect(a.links.map((l) => l.href)).toEqual(["/accounts?open=acc1", "/pipeline?open=d1"]);
  });

  it("lists renewals soonest first with their value", () => {
    const a = renewalsAnswer([
      { id: "c1", title: "Colocation", accountName: "Zamtel", days: 12, annualValue: 50_000_00 },
      { id: "c2", title: "Fibre", accountName: "Mopani", days: 0, annualValue: 20_000_00 },
    ]);
    expect(a.text).toBe("2 contracts end in the next 90 days, worth K70K a year. Soonest first:");
    expect(a.links[1]!.detail).toBe("Mopani, ends today, K20K a year");
    expect(a.links[0]!.href).toBe("/contracts?open=c1");
    expect(renewalsAnswer([]).text).toMatch(/No signed contracts/);
  });
});

describe("names, links and grades", () => {
  it("normalises names for comparison: case, possessives, apostrophes and punctuation", () => {
    expect(normalise("  Kafue's Water-Trust, Ltd. ")).toBe("kafue water trust ltd");
    expect(normalise("O\u2019Brien & Sons")).toBe("obrien sons");
  });

  it("names every grade", () => {
    expect(["PLATINUM", "GOLD", "SILVER", "BRONZE"].map((g) => gradeName(g as never))).toEqual([
      "Platinum",
      "Gold",
      "Silver",
      "Bronze",
    ]);
  });

  it("links to the deal, its score tab, the account and the contract, with ids encoded", () => {
    expect(dealHref("d 1")).toBe("/pipeline?open=d%201");
    expect(dealHref("d1", "score")).toBe("/pipeline?open=d1&tab=score");
    expect(accountHref("a/1")).toBe("/accounts?open=a%2F1");
    expect(contractHref("c1")).toBe("/contracts?open=c1");
  });
});

describe("answers with nothing to look up", () => {
  it("help says what Brutus can answer and offers the three starter questions", () => {
    const a = helpAnswer();
    expect(a.text).toMatch(/deals to work first/);
    expect(a.text).toMatch(/renewal/);
    expect(a.links).toEqual([]);
    expect(a.followUps).toHaveLength(3);
  });

  it("an unknown deal or account asks which one, and offers a way on", () => {
    expect(noDealAnswer()).toMatchObject({
      text: expect.stringMatching(/Which deal do you mean\?/),
      links: [],
      followUps: ["Which deals need attention?"],
    });
    const account = noAccountAnswer();
    expect(account.text).toMatch(/Which account do you mean\?/);
    expect(account.followUps).toHaveLength(2);
  });

  it("a role with no access to deals or accounts is told so, with nothing to tap", () => {
    expect(noAccessAnswer()).toMatchObject({
      text: expect.stringMatching(/cannot see deals or accounts/),
      links: [],
      followUps: [],
    });
  });
});

describe("glossary definitions", () => {
  const ctx = { path: "/accounts", openId: null };
  it("answers what a term means from the glossary", () => {
    expect(detectIntent("What is ARR?", ctx)).toEqual({ kind: "define", term: "arr" });
    expect(detectIntent("what does ABM mean", ctx)).toEqual({
      kind: "define",
      term: "keyAccounts",
    });
    expect(detectIntent("what is the weighted pipeline", ctx)).toEqual({
      kind: "define",
      term: "weighted",
    });
    expect(defineAnswer("arr").text).toContain("Annual recurring revenue");
  });
  it("still treats a grade question about a deal as a score question", () => {
    expect(detectIntent("why is this deal Bronze", ctx).kind).toBe("score");
  });
});

describe("detectIntent: who to contact", () => {
  it.each([
    "Who should I contact today?",
    "any campaign ideas",
    "who to call",
    "who should we follow up",
  ])("%s asks for people and campaigns", (q) => {
    expect(detectIntent(q, { path: "/dashboard", openId: null })).toEqual({ kind: "contact" });
  });
});
