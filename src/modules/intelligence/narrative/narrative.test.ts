import { describe, expect, it } from "vitest";

import {
  acceptNarrative,
  acceptOneLiner,
  buildFocusPrompt,
  buildRecommendationPrompt,
  focusTask,
  recommendationFallback,
  recommendationTask,
  type FocusFacts,
  type RecommendationFacts,
} from "./service";

// E5-02: the words around a recommendation. docs/05-qa/01-test-strategy.md, "AI features":
// the prompt is built from the rule engine's facts only, and every reply is checked by
// acceptNarrative before it is shown or cached.

const facts: RecommendationFacts = {
  accountName: "Zambezi Commercial Bank",
  productCode: "DRAAS",
  productName: "Disaster Recovery as a Service",
  probability: 0.7,
  estimatedValue: 200_000_00,
  reasons: [
    "Colocation customers without disaster recovery",
    "Attended a data-centre tour in the last 180 days (+15%)",
  ],
  catalogue: [
    { code: "DRAAS", name: "Disaster Recovery as a Service" },
    { code: "COLO", name: "Colocation (rack)" },
    { code: "BACKUP", name: "Backup as a Service" },
    { code: "MSEC", name: "Managed Security / SOC" },
    { code: "FIB", name: "Dedicated Fibre Internet" },
  ],
};

describe("buildRecommendationPrompt", () => {
  const prompt = buildRecommendationPrompt(facts);

  it("contains every fact from the rule engine", () => {
    expect(prompt).toContain("Account: Zambezi Commercial Bank");
    expect(prompt).toContain("Recommended product: Disaster Recovery as a Service");
    expect(prompt).toContain("Adoption probability: 70%");
    expect(prompt).toContain("Estimated annual value: K200,000");
    expect(prompt).toContain("- Colocation customers without disaster recovery");
    expect(prompt).toContain("- Attended a data-centre tour in the last 180 days (+15%)");
  });

  it("asks for one or two sentences and forbids anything not in the facts", () => {
    expect(prompt).toMatch(/one or two (plain )?sentences/i);
    expect(prompt).toMatch(/do not add any number, price, percentage or product/i);
  });

  it("includes nothing else from the account, even when more is passed in", () => {
    const leaky = {
      ...facts,
      contacts: [
        { name: "Ruth Phiri", email: "ruth.phiri@zcb.example.zm", phone: "+260971234567" },
      ],
      otherAccounts: ["Konkola Copper Resources"],
      ownerEmail: "mutale@compass.zm",
    } as RecommendationFacts;
    const out = buildRecommendationPrompt(leaky);
    expect(out).toBe(prompt);
    for (const secret of ["Ruth", "ruth.phiri", "+260", "Konkola", "mutale@"]) {
      expect(out).not.toContain(secret);
    }
    // The other catalogue products are for checking the reply, not for the model to talk about.
    expect(out).not.toContain("Managed Security");
    expect(out).not.toContain("Backup as a Service");
  });

  it("is the same text for the same facts (the cache key depends on it)", () => {
    expect(buildRecommendationPrompt({ ...facts })).toBe(prompt);
    expect(buildRecommendationPrompt({ ...facts, probability: 0.75 })).not.toBe(prompt);
    expect(buildRecommendationPrompt({ ...facts, reasons: [facts.reasons[0]!] })).not.toBe(prompt);
  });
});

describe("acceptNarrative", () => {
  const good =
    "Zambezi Commercial Bank already runs colocation with us and toured the data centre recently, so Disaster Recovery as a Service is a natural next step at 70% likelihood.";

  it("accepts a short reply that only uses the facts", () => {
    expect(acceptNarrative(good, facts)).toEqual({ ok: true, text: good });
  });

  it("accepts the facts' own numbers in the usual spellings", () => {
    for (const reply of [
      "DRaaS is worth K200,000 a year to them, with a 70% chance of adoption.",
      "Worth about K200k a year. Adoption looks 70 % likely.",
      "ZMW 200,000 a year and a +15% lift from the tour.",
      "A 15% lift from the tour takes it to 70%.",
    ]) {
      expect(acceptNarrative(reply, facts), reply).toMatchObject({ ok: true });
    }
  });

  it("tidies the text it accepts: trims, joins lines and strips wrapping quotes", () => {
    expect(acceptNarrative('  "Offer DRaaS now.\nThey toured the data centre."  ', facts)).toEqual({
      ok: true,
      text: "Offer DRaaS now. They toured the data centre.",
    });
  });

  it.each<[string, string, string]>([
    ["empty", "", "empty"],
    ["only spaces", "   \n ", "empty"],
    [
      "longer than 300 characters",
      `${"Offer disaster recovery to this bank today. ".repeat(8)}`,
      "too long",
    ],
    [
      "more than three sentences",
      "Offer DRaaS. They have colocation. They toured the data centre. Call the CIO today.",
      "too many sentences",
    ],
    [
      "a percentage that is not in the facts",
      "There is an 85% chance they buy DRaaS.",
      "number not in the facts",
    ],
    [
      "a price that is not in the facts",
      "DRaaS would add K350,000 a year.",
      "number not in the facts",
    ],
    ["a dollar amount", "DRaaS would add $20,000 a year.", "number not in the facts"],
    ["a made-up count", "They run 12 racks with us, so DRaaS fits.", "number not in the facts"],
    [
      "a product that is not in the facts (by name)",
      "Offer DRaaS and Managed Security together.",
      "product not in the facts",
    ],
    [
      "a product that is not in the facts (by code)",
      "Offer DRaaS, then BACKUP next quarter.",
      "product not in the facts",
    ],
    [
      "another account's name is not checked, but its number is",
      "Like Konkola, who pay K90,000.",
      "number not in the facts",
    ],
  ])("rejects a reply that is %s", (_name, reply, reason) => {
    expect(acceptNarrative(reply, facts)).toEqual({ ok: false, reason });
  });

  it("lets the recommended product be named by code, name or common short form", () => {
    for (const reply of [
      "Offer DRAAS.",
      "Offer DRaaS.",
      "Offer Disaster Recovery as a Service.",
      "They have colocation, so offer disaster recovery.",
    ]) {
      expect(acceptNarrative(reply, facts), reply).toMatchObject({ ok: true });
    }
  });

  it("allows the 180 and the +15% that appear in the reasons", () => {
    expect(
      acceptNarrative("They toured the data centre in the last 180 days, a +15% lift.", facts),
    ).toMatchObject({ ok: true });
  });
});

describe("recommendationFallback: what a judge sees when Brutus is down", () => {
  it("is the spec's template, exactly", () => {
    expect(recommendationFallback(facts)).toBe(
      "Recommend Disaster Recovery as a Service (70%): Colocation customers without disaster recovery; Attended a data-centre tour in the last 180 days (+15%).",
    );
  });

  it("passes its own check, so the fallback can never be rejected", () => {
    expect(acceptNarrative(recommendationFallback(facts), facts)).toMatchObject({ ok: true });
  });
});

// E5-04: Focus List one-liners go through the same rules.
describe("Focus List one-liners", () => {
  const focus: FocusFacts = {
    dealName: "Zambezi Commercial Bank - DRaaS",
    accountName: "Zambezi Commercial Bank",
    stage: "Negotiate",
    grade: "Gold",
    score: 58,
    weightedValue: 928_800_00,
    urgency: "Closes in 12 days",
    nextStep: "Add a technical stakeholder",
    productCodes: ["DRAAS"],
    catalogue: facts.catalogue,
  };

  it("the prompt holds what the row shows and asks for one sentence", () => {
    const prompt = buildFocusPrompt(focus);
    for (const fact of [
      "Deal: Zambezi Commercial Bank - DRaaS",
      "Account: Zambezi Commercial Bank",
      "Stage: Negotiate",
      "Grade: Gold (score 58)",
      "Weighted value: K928.8K",
      "Urgency: Closes in 12 days",
      "Next step: Add a technical stakeholder",
    ]) {
      expect(prompt).toContain(fact);
    }
    expect(prompt).toMatch(/one short plain sentence/i);
    expect(prompt).toMatch(/do not add any number, price, percentage, date or product/i);
    expect(buildFocusPrompt({ ...focus })).toBe(prompt);
    expect(buildFocusPrompt({ ...focus, urgency: null, nextStep: null })).toContain(
      "Urgency: none\nNext step: none",
    );
  });

  it("includes nothing else, even when more is passed in", () => {
    const leaky = { ...focus, ownerEmail: "mutale@compass.zm", amount: 1_200_000_00 } as FocusFacts;
    expect(buildFocusPrompt(leaky)).toBe(buildFocusPrompt(focus));
  });

  it("accepts a sentence built from the facts", () => {
    for (const reply of [
      "This Gold deal closes in 12 days, so add a technical stakeholder now.",
      "K928.8K weighted and closing in 12 days: bring in a technical stakeholder.",
      "Score 58 in Negotiate, closing in 12 days. Add a technical stakeholder.",
      "The DRaaS deal at Zambezi Commercial Bank closes in 12 days.",
    ]) {
      expect(acceptOneLiner(reply, focus), reply).toMatchObject({ ok: true });
    }
  });

  it.each<[string, string, string]>([
    ["empty", " ", "empty"],
    [
      "over 200 characters",
      "Add a technical stakeholder to this Gold deal today. ".repeat(5),
      "too long",
    ],
    ["three sentences", "It closes soon. Add a stakeholder. Call them.", "too many sentences"],
    [
      "a day count that is not in the facts",
      "It closes in 5 days, so move now.",
      "number not in the facts",
    ],
    [
      "a value that is not in the facts",
      "Worth K2M weighted, closing in 12 days.",
      "number not in the facts",
    ],
    [
      "a probability nobody computed",
      "There is an 80% chance it closes in 12 days.",
      "number not in the facts",
    ],
    [
      "another product",
      "Closes in 12 days, and pitch Managed Security too.",
      "product not in the facts",
    ],
  ])("rejects a one-liner with %s", (_name, reply, reason) => {
    expect(acceptOneLiner(reply, focus)).toEqual({ ok: false, reason });
  });
});

// E5-07: what the Brutus crm-narrative task is sent. The rule output goes as a list of facts,
// with the numbers a reply may use and the product names it may not.
describe("recommendationTask", () => {
  const task = recommendationTask(facts);

  it("sends the rule output as facts, the same lines the prompt lists", () => {
    expect(task.kind).toBe("recommendation");
    expect(task.facts).toEqual([
      "Account: Zambezi Commercial Bank",
      "Recommended product: Disaster Recovery as a Service",
      "Adoption probability: 70%",
      "Estimated annual value: K200,000",
      "Reason: Colocation customers without disaster recovery",
      "Reason: Attended a data-centre tour in the last 180 days (+15%)",
    ]);
    const prompt = buildRecommendationPrompt(facts);
    for (const fact of task.facts.slice(0, 4)) expect(prompt).toContain(fact);
  });

  it("allows the probability and the value as numbers", () => {
    expect(task.numbers).toEqual([70, 200_000]);
  });

  it("names every other product as a term to avoid, and never the recommended one", () => {
    expect(task.avoidTerms).toEqual(
      expect.arrayContaining(["colo", "colocation", "backup", "managed security", "soc", "fib"]),
    );
    expect(task.avoidTerms).not.toContain("draas");
    expect(task.avoidTerms).not.toContain("disaster recovery as a service");
    expect(new Set(task.avoidTerms).size).toBe(task.avoidTerms!.length);
  });

  it("keeps inside the task's limits: 24 facts of 300 characters, 80 terms", () => {
    const big = recommendationTask({
      ...facts,
      reasons: Array.from({ length: 40 }, (_, i) => `${i} ${"x".repeat(400)}`),
      catalogue: Array.from({ length: 200 }, (_, i) => ({ code: `P${i}00`, name: `Product ${i}` })),
    });
    expect(big.facts).toHaveLength(24);
    expect(Math.max(...big.facts.map((f) => f.length))).toBeLessThanOrEqual(300);
    expect(big.avoidTerms!.length).toBeLessThanOrEqual(80);
  });

  it("carries nothing else from the account", () => {
    const leaky = { ...facts, ownerEmail: "mutale@compass.zm", contacts: [{ name: "Ruth Phiri" }] };
    const sent = JSON.stringify(recommendationTask(leaky));
    expect(sent).not.toContain("mutale");
    expect(sent).not.toContain("Ruth");
  });
});

describe("focusTask", () => {
  const focus: FocusFacts = {
    dealName: "Kafue Bank - DRaaS",
    accountName: "Kafue Bank",
    stage: "Negotiate",
    grade: "Gold",
    score: 58,
    weightedValue: 1_500_000_00,
    urgency: "Quiet 18 days",
    nextStep: null,
    productCodes: ["DRAAS"],
    catalogue: facts.catalogue,
  };
  const task = focusTask(focus);

  it("sends what the row shows, with 'none' where there is nothing", () => {
    expect(task).toMatchObject({
      kind: "focus",
      facts: [
        "Deal: Kafue Bank - DRaaS",
        "Account: Kafue Bank",
        "Stage: Negotiate",
        "Grade: Gold (score 58)",
        "Weighted value: K1.5M",
        "Urgency: Quiet 18 days",
        "Next step: none",
      ],
      numbers: [58, 1_500_000],
    });
    for (const fact of task.facts) expect(buildFocusPrompt(focus)).toContain(fact);
  });

  it("avoids the products the deal is not about", () => {
    expect(task.avoidTerms).toContain("colocation");
    expect(task.avoidTerms).not.toContain("draas");
  });
});

// Test strategy, AI rule 8: a fault seen in real Brutus output becomes a rejection rule.
describe("a reply cut off before its full stop (seen on brutus-dev, 2026-12-02)", () => {
  it("is rejected as unfinished, for a narrative and for a one-liner", () => {
    const cut =
      "Offer Disaster Recovery as a Service to Zambezi Commercial Bank because they are colocation";
    expect(acceptNarrative(cut, facts)).toEqual({ ok: false, reason: "unfinished" });
    expect(acceptNarrative(`${cut} customers.`, facts).ok).toBe(true);
    const focus: FocusFacts = {
      dealName: "Kafue Bank - DRaaS",
      accountName: "Kafue Bank",
      stage: "Negotiate",
      grade: "Gold",
      score: 58,
      weightedValue: 1_500_000_00,
      urgency: "Quiet 18 days",
      nextStep: null,
      productCodes: ["DRAAS"],
      catalogue: facts.catalogue,
    };
    expect(acceptOneLiner("Quiet 18 days, call the", focus)).toEqual({
      ok: false,
      reason: "unfinished",
    });
    expect(acceptOneLiner("Quiet 18 days, call today!", focus).ok).toBe(true);
  });
});

// E12-16: an organisation that works in another currency gets its facts, and the checker, in
// that currency. Amounts are minor units of it and are never converted.
describe("a dollar organisation", () => {
  const usd: RecommendationFacts = { ...facts, currency: "USD" };

  it("tells Brutus the value in its own currency", () => {
    expect(buildRecommendationPrompt(usd)).toContain("Estimated annual value: $200,000");
    expect(recommendationTask(usd).numbers).toContain(200_000);
  });

  it("accepts a reply that uses its own sign and the value from the facts", () => {
    expect(acceptNarrative("DRaaS is worth $200,000 a year to this bank.", usd).ok).toBe(true);
  });

  it("still refuses another currency, or a number not in the facts", () => {
    expect(acceptNarrative("DRaaS is worth €200,000 a year to this bank.", usd)).toEqual({
      ok: false,
      reason: "number not in the facts",
    });
    expect(acceptNarrative("DRaaS is worth $350,000 a year to this bank.", usd).ok).toBe(false);
  });

  it("a kwacha organisation still refuses a dollar amount", () => {
    expect(acceptNarrative("DRaaS is worth $200,000 a year to this bank.", facts).ok).toBe(false);
  });

  it("reads yen, which have no minor unit, at face value", () => {
    const yen: RecommendationFacts = { ...facts, currency: "JPY", estimatedValue: 2_000_000 };
    expect(buildRecommendationPrompt(yen)).toContain("¥2,000,000");
    expect(acceptNarrative("DRaaS is worth ¥2,000,000 a year to this bank.", yen).ok).toBe(true);
  });
});
