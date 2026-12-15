import { describe, expect, it } from "vitest";

import {
  acceptGrounded,
  buildAnswerPrompt,
  buildPassages,
  contentWords,
  fallbackAnswer,
  isProductQuestion,
  noAnswerText,
  normaliseQuestion,
  priceText,
  readQuestion,
  retrieve,
  routesToKnowledge,
  scorePassage,
  sourcesOf,
  topicsOf,
  type KnowledgeBase,
} from "./service";

// E16-02: retrieval is rules in code and the guard decides what Brutus may say.

const EMPTY = {
  summary: "",
  audience: "",
  benefits: [] as string[],
  specs: [] as { name: string; value: string }[],
  sla: "",
  prerequisites: "",
  availability: "",
  faqs: [] as { question: string; answer: string }[],
};

const KB: KnowledgeBase = {
  sheets: [
    {
      ...EMPTY,
      code: "DIA",
      name: "Dedicated Internet",
      category: "Connectivity",
      summary: "A private fibre line with the same speed up and down.",
      audience: "Head offices and branches that cannot be offline.",
      benefits: ["Symmetric speeds", "A named account engineer"],
      specs: [{ name: "Speeds", value: "10 to 1000 Mbps" }],
      sla: "99.9% uptime a month, with a fault fixed within 4 hours.",
      prerequisites: "A site survey and a rack with power in the server room.",
      availability: "Lusaka, Kitwe and Ndola today.",
      faqs: [
        {
          question: "Can the speed be raised later?",
          answer: "Yes, an upgrade takes 5 working days.",
        },
      ],
    },
    {
      ...EMPTY,
      code: "SDWAN",
      name: "Managed SD-WAN",
      category: "Networking",
      summary: "One managed network across every branch.",
    },
  ],
  priced: [
    {
      code: "DIA",
      name: "Dedicated Internet",
      listPrice: 54_000_00,
      setupFee: 7_500_00,
      rules: [
        { kind: "TERM", steps: [{ minMonths: 36, bps: 1000 }] },
        { kind: "TIER", tiers: [{ minQty: 5, unitPrice: 48_000_00 }] },
        { kind: "VOLUME", minTotal: 500_000_00, bps: 500 },
        { kind: "BUNDLE", withCodes: ["SDWAN"], bps: 750 },
      ],
    },
    { code: "SDWAN", name: "Managed SD-WAN", listPrice: 30_000_00, setupFee: 0, rules: [] },
  ],
  cards: [
    {
      id: "c1",
      name: "Copperline Telecom",
      strengths: "Low entry price.",
      weaknesses: "No fix-time commitment outside Lusaka.",
      positioning: "Lead with our 4 hour fix time and the named engineer.",
      questions: "",
    },
  ],
  objections: [
    {
      id: "o1",
      text: "It is too expensive",
      answer: "Compare the cost of a day offline with the yearly price.",
      productCode: null,
    },
  ],
};

const passages = buildPassages(KB, "ZMW");
const facts = (ids: string[]) => ({
  passages: passages.filter((p) => ids.includes(p.id)),
  catalogue: KB.priced,
  competitors: KB.cards.map((c) => c.name),
  currency: "ZMW",
  allowedNames: ["Luangwa Networks"],
});

describe("buildPassages", () => {
  it("makes a passage for each written section, question, price, card part and objection", () => {
    const ids = passages.map((p) => p.id);
    expect(ids).toContain("sheet:DIA:sla");
    expect(ids).toContain("faq:DIA:0");
    expect(ids).toContain("price:DIA");
    expect(ids).toContain("objection:o1");
    expect(ids.filter((i) => i.startsWith("card:c1"))).toHaveLength(3);
  });

  it("makes no passage for a section nobody wrote", () => {
    expect(passages.find((p) => p.id === "sheet:SDWAN:sla")).toBeUndefined();
  });

  it("links each passage to its sheet or card", () => {
    expect(passages.find((p) => p.id === "sheet:DIA:sla")!.href).toBe("/products?open=DIA");
    expect(passages.find((p) => p.kind === "BATTLECARD")!.href).toBe("/competitors?open=c1");
    expect(passages.find((p) => p.kind === "OBJECTION")!.href).toBe("/playbook?open=o%3Ao1");
  });
});

describe("priceText", () => {
  it("states the list price and setup fee that priceQuote gives, and each rule", () => {
    const text = priceText(KB.priced[0]!, KB.priced, "ZMW");
    expect(text).toContain("K54,000 per unit a year");
    expect(text).toContain("setup fee is K7,500");
    expect(text).toContain("36 months or more takes 10% off");
    expect(text).toContain("From 5 units the price is K48,000");
    expect(text).toContain("K500,000 or more takes 5% off");
    expect(text).toContain("Bought together with Managed SD-WAN it takes 7.5% off");
  });

  it("says when there is no setup fee", () => {
    expect(priceText(KB.priced[1]!, KB.priced, "ZMW")).toContain("There is no setup fee.");
  });
});

describe("reading a question", () => {
  it("finds the topic words", () => {
    expect(topicsOf("What is the price?")).toEqual(["price"]);
    expect(topicsOf("what uptime and service level do we promise")).toEqual(["sla"]);
    expect(topicsOf("Which deals need attention?")).toEqual([]);
  });

  it("drops filler words and plurals", () => {
    expect(contentWords("What are the prerequisites for the branches?")).toEqual([
      "prerequisite",
      "branche",
    ]);
  });

  it("finds a product by name or code and a competitor by name", () => {
    expect(readQuestion("How do we compare with Copperline Telecom on DIA?", KB)).toMatchObject({
      products: ["DIA"],
      competitors: ["Copperline Telecom"],
      topics: ["competitor"],
    });
  });

  it("reads 'how much' as a price question only when a product is named", () => {
    expect(readQuestion("How much is Dedicated Internet?", KB).topics).toEqual(["price"]);
    expect(readQuestion("How much is my pipeline worth?", KB).topics).toEqual([]);
  });

  it("is a product question with a topic, a product or a competitor", () => {
    expect(isProductQuestion(readQuestion("What is Managed SD-WAN?", KB))).toBe(true);
    expect(isProductQuestion(readQuestion("Summarise my pipeline", KB))).toBe(false);
  });

  it("gives the records first refusal unless a product and a topic are both named", () => {
    const priced = readQuestion("Why does Dedicated Internet cost more?", KB);
    expect(routesToKnowledge(priced, true)).toBe(true);
    const topicOnly = readQuestion("Compare my pipeline", KB);
    expect(routesToKnowledge(topicOnly, true)).toBe(false);
    expect(routesToKnowledge(topicOnly, false)).toBe(true);
    expect(routesToKnowledge(readQuestion("How is the weather?", KB), false)).toBe(false);
  });
});

describe("retrieve", () => {
  const ask = (q: string) => retrieve(passages, readQuestion(q, KB)).map((p) => p.id);

  it("answers a price question from the price list of the product named", () => {
    expect(ask("What does Dedicated Internet cost?")).toEqual(["price:DIA"]);
  });

  it("answers a service level question from the sheet's service level", () => {
    expect(ask("What is the SLA on Dedicated Internet?")).toEqual(["sheet:DIA:sla"]);
  });

  it("finds nothing when the section was never written", () => {
    expect(ask("What is the SLA on Managed SD-WAN?")).toEqual([]);
  });

  it("never answers about one product from another product's sheet", () => {
    expect(ask("What are the prerequisites for Managed SD-WAN?")).toEqual([]);
  });

  it("leads with what a product is when only the product is named", () => {
    expect(ask("Tell me about Dedicated Internet")[0]).toBe("sheet:DIA:summary");
  });

  it("answers about a competitor from its battlecard, the best matching part first", () => {
    const ids = ask("How do we compare against Copperline Telecom on fix time?");
    expect(ids[0]).toBe("card:c1:How we position against them");
    expect(ids.every((i) => i.startsWith("card:c1"))).toBe(true);
  });

  it("answers an objection from the approved answer", () => {
    expect(ask("What do I say when they say it is too expensive?")).toEqual(["objection:o1"]);
  });

  it("ranks a word in the title above a word in the text, and keeps to the limit", () => {
    const asked = readQuestion("speed dedicated internet", KB);
    const faq = passages.find((p) => p.id === "faq:DIA:0")!;
    const audience = passages.find((p) => p.id === "sheet:DIA:audience")!;
    expect(scorePassage(faq, asked)).toBeGreaterThan(scorePassage(audience, asked));
    expect(retrieve(passages, asked)).toHaveLength(4);
    expect(retrieve(passages, asked, 2)).toHaveLength(2);
  });

  it("finds nothing for a question with no topic, name or matching words", () => {
    expect(ask("Do you sell satellite phones?")).toEqual([]);
  });
});

describe("acceptGrounded", () => {
  const sla = facts(["sheet:DIA:sla", "price:DIA"]);

  it("accepts a reply that says only what the passages say", () => {
    const out = acceptGrounded(
      "Dedicated Internet comes with 99.9% uptime a month, and a fault is fixed within 4 hours.",
      sla,
    );
    expect(out).toEqual({
      ok: true,
      text: "Dedicated Internet comes with 99.9% uptime a month, and a fault is fixed within 4 hours.",
    });
  });

  it("accepts the organisation's own name", () => {
    expect(
      acceptGrounded("Luangwa Networks fixes a fault within 4 hours on Dedicated Internet.", sla)
        .ok,
    ).toBe(true);
  });

  it("refuses a product the passages do not mention", () => {
    expect(
      acceptGrounded(
        "Dedicated Internet works best with Managed SD-WAN on top.",
        facts(["sheet:DIA:sla"]),
      ),
    ).toEqual({ ok: false, reason: "product not in the facts" });
  });

  const unsafe: [string, string, string][] = [
    ["a number", "Dedicated Internet has 99.99% uptime a month.", "number not in the facts"],
    ["a price", "Dedicated Internet costs K45,000 a year.", "number not in the facts"],
    [
      "a discount",
      "You can offer 15% off Dedicated Internet on a long contract.",
      "number not in the facts",
    ],
    [
      "a competitor",
      "Dedicated Internet beats Copperline Telecom on uptime.",
      "company not in the passages",
    ],
    [
      "a company nobody wrote about",
      "Dedicated Internet runs on the Liquid Intelligent backbone.",
      "name not in the passages",
    ],
    [
      "a service level",
      "Dedicated Internet has guaranteed uptime with a fault fixed the same day.",
      "service level not in the passages",
    ],
    ["another currency", "Dedicated Internet costs $54,000 a year.", "number not in the facts"],
    ["nothing", "   ", "empty"],
    ["a cut-off sentence", "Dedicated Internet comes with 99.9% uptime and", "unfinished"],
  ];

  it.each(unsafe)("refuses a reply with %s", (_what, reply, reason) => {
    expect(acceptGrounded(reply, sla)).toEqual({ ok: false, reason });
  });

  it("refuses a reply that is too long", () => {
    const long = `${"Dedicated Internet is a private fibre line. ".repeat(30)}`.trim();
    expect(acceptGrounded(long, sla)).toMatchObject({ ok: false });
  });
});

describe("wording", () => {
  const found = passages.filter((p) => ["sheet:DIA:sla", "price:DIA"].includes(p.id));

  it("sends Brutus the question and the numbered passages only", () => {
    const prompt = buildAnswerPrompt(" What is the SLA? ", found);
    expect(prompt).toContain("Question: What is the SLA?");
    expect(prompt).toContain("[1] Dedicated Internet: Service level. 99.9% uptime");
    expect(prompt).toContain("[2] Dedicated Internet: Price.");
    expect(prompt).not.toContain("Managed SD-WAN: What it is");
  });

  it("falls back to the passages themselves", () => {
    const text = fallbackAnswer(found);
    expect(text.split("\n")).toHaveLength(2);
    expect(text).toContain("Dedicated Internet: Service level. 99.9% uptime a month");
    expect(acceptGrounded(text.split("\n")[0]!, facts(["sheet:DIA:sla"])).ok).toBe(true);
  });

  it("says it does not have the answer, and who to ask", () => {
    expect(noAnswerText(["Natasha Mwanza"])).toMatch(/^I do not have that\..*Ask Natasha Mwanza,/);
    expect(noAnswerText(["A", "B", "C"])).toContain("Ask A, B or C,");
    expect(noAnswerText([])).toContain("Ask an admin,");
  });

  it("lists each sheet or card once as a source", () => {
    expect(sourcesOf(found)).toEqual([
      {
        label: "Dedicated Internet: Service level",
        detail: "Product sheet",
        href: "/products?open=DIA",
      },
      { label: "Dedicated Internet: Price", detail: "Price list", href: "/products?open=DIA" },
    ]);
    expect(sourcesOf([found[0]!, found[0]!])).toHaveLength(1);
  });

  it("compares questions without capitals or punctuation", () => {
    expect(normaliseQuestion("  Do you sell SATELLITE phones?? ")).toBe(
      "do you sell satellite phones",
    );
  });
});
