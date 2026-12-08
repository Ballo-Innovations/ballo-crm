import { describe, expect, it } from "vitest";

import { DEFAULT_STAGE_CONFIG } from "@/modules/pipeline/service";
import { DEFAULT_STAGES } from "@/modules/pipeline/types";
import { DEFAULT_SECTORS } from "@/modules/sectors/types";

import {
  acceptChatReply,
  acceptFigures,
  acceptSetupReply,
  buildRevisePrompt,
  buildSetupPrompt,
  cleanSay,
  MAX_SITE_TEXT,
  setupAsReply,
  templateSetup,
  withCorrection,
} from "./service";
import { businessProfileSchema, setupSchema } from "./types";

// ADR-005 onboarding: a new organisation describes its business; Brutus drafts its pipeline
// stages and a starter product list; the admin edits and confirms. No test calls Brutus: a
// reply is only ever a string handed to `acceptSetupReply`, and anything it does not accept
// falls back to the template (test strategy, "AI features").

const profile = {
  company: "Kafue Valley Foods",
  industry: "We supply packaged foods to supermarkets and hotels across Zambia.",
};

const goodReply = JSON.stringify({
  stages: [
    { name: "New enquiry", probability: 10 },
    { name: "Sampling", probability: 30 },
    { name: "Quote sent", probability: 55 },
    { name: "Terms agreed", probability: 80 },
  ],
  products: [
    { code: "MAIZE", name: "Maize meal supply", category: "Staples", pricePerYear: 250000 },
    { code: "OIL", name: "Cooking oil supply", category: "Staples", pricePerYear: 180000.5 },
  ],
});

describe("templateSetup", () => {
  it("is the standard six stages and an empty product list", () => {
    const setup = templateSetup();
    expect(setup.stages).toEqual(DEFAULT_STAGE_CONFIG);
    expect(setup.products).toEqual([]);
    expect(setupSchema.safeParse(setup).success).toBe(true);
  });
});

describe("buildSetupPrompt", () => {
  it("carries the company and what it sells, and asks for JSON only", () => {
    const prompt = buildSetupPrompt(profile);
    expect(prompt).toContain("Kafue Valley Foods");
    expect(prompt).toContain("packaged foods");
    expect(prompt).toContain("JSON");
  });

  it("is the same text for the same profile, so the reply can be cached", () => {
    expect(buildSetupPrompt(profile)).toBe(buildSetupPrompt({ ...profile }));
  });

  it("asks for prices in the organisation's currency, kwacha by default (E12-16)", () => {
    expect(buildSetupPrompt(profile)).toContain("Zambian Kwacha (ZMW)");
    expect(buildSetupPrompt({ ...profile, currency: "USD" })).toContain("US Dollar (USD)");
  });
});

describe("acceptSetupReply in another currency (E12-16)", () => {
  const reply = (price: number) =>
    JSON.stringify({
      stages: [
        { stage: "QUALIFY", name: "Qualify", probability: 10 },
        { stage: "NEGOTIATE", name: "Negotiate", probability: 60 },
      ],
      products: [{ code: "BOX", name: "Box", category: "Goods", pricePerYear: price }],
    });

  it("stores the price as minor units of the currency", () => {
    const usd = acceptSetupReply(reply(1200.5), "USD");
    const jpy = acceptSetupReply(reply(1200), "JPY");
    expect(usd.ok).toBe(true);
    expect(jpy.ok).toBe(true);
    expect(usd.ok && JSON.parse(usd.text).products[0].listPrice).toBe(120_050);
    expect(jpy.ok && JSON.parse(jpy.text).products[0].listPrice).toBe(1_200);
  });
});

describe("acceptSetupReply", () => {
  const accepted = (reply: string) => {
    const out = acceptSetupReply(reply);
    if (!out.ok) throw new Error(`rejected: ${out.reason}`);
    return setupSchema.parse(JSON.parse(out.text));
  };

  it("takes a well-formed reply: stage names, percentages as probabilities, kwacha as ngwee", () => {
    const setup = accepted(goodReply);
    // E12-17: Brutus proposes stages of the company's own; new ones get a key when saved.
    expect(setup.stages[2]).toEqual({ stage: null, name: "Quote sent", probability: 0.55 });
    expect(setup.products[0]).toEqual({
      code: "MAIZE",
      name: "Maize meal supply",
      category: "Staples",
      listPrice: 25_000_000,
    });
    // Money is whole ngwee.
    expect(setup.products[1]!.listPrice).toBe(18_000_050);
  });

  it("keeps won and lost as they are: Brutus only names the open stages", () => {
    const setup = accepted(goodReply);
    expect(setup.stages.find((s) => s.stage === "CLOSED_WON")).toEqual(DEFAULT_STAGES[4]);
    expect(setup.stages.slice(-2).map((s) => s.stage)).toEqual(["CLOSED_WON", "CLOSED_LOST"]);
    expect(setup.stages).toHaveLength(6);
  });

  it("reads JSON wrapped in a code fence or in chatter", () => {
    expect(accepted("```json\n" + goodReply + "\n```").products).toHaveLength(2);
    expect(accepted("Here is your setup:\n" + goodReply + "\nGood luck!").products).toHaveLength(2);
  });

  // E12-17: the reply decides how many open stages there are and their order; a stage named like
  // a standard one keeps that stage's key.
  it("takes the open stages it proposes, in order, keeping a standard stage's key by name", () => {
    const setup = accepted(
      JSON.stringify({
        stages: [
          { name: "qualify", probability: 10 },
          { name: "Site survey", probability: 30 },
          { name: "Tender", probability: 60 },
        ],
        products: [],
      }),
    );
    expect(setup.stages.map((s) => [s.stage, s.name])).toEqual([
      ["QUALIFY", "qualify"],
      [null, "Site survey"],
      [null, "Tender"],
      ["CLOSED_WON", "Closed won"],
      ["CLOSED_LOST", "Closed lost"],
    ]);
  });

  it("tidies product codes and drops repeats", () => {
    const setup = accepted(
      JSON.stringify({
        stages: JSON.parse(goodReply).stages,
        products: [
          { code: "maize meal", name: "Maize", category: "Staples", pricePerYear: 10 },
          { code: "MAIZE-MEAL", name: "Maize again", category: "Staples", pricePerYear: 10 },
        ],
      }),
    );
    expect(setup.products.map((p) => p.code)).toEqual(["MAIZEMEAL"]);
  });

  it.each([
    ["not JSON at all", "I think you should have five stages."],
    ["an empty reply", ""],
    ["no stages", JSON.stringify({ products: [] })],
    [
      "probabilities that go down",
      JSON.stringify({
        stages: [
          { stage: "QUALIFY", name: "A", probability: 60 },
          { stage: "PROPOSE", name: "B", probability: 20 },
        ],
        products: [],
      }),
    ],
    [
      "one open stage only",
      JSON.stringify({ stages: [{ stage: "QUALIFY", name: "A", probability: 10 }], products: [] }),
    ],
    [
      "a stage without a name",
      JSON.stringify({
        stages: [{ name: "A", probability: 10 }, { probability: 20 }],
        products: [],
      }),
    ],
    [
      "more than ten open stages",
      JSON.stringify({
        stages: Array.from({ length: 11 }, (_, i) => ({ name: `S${i}`, probability: 5 + i })),
        products: [],
      }),
    ],
    [
      "a negative price",
      JSON.stringify({
        stages: JSON.parse(goodReply).stages,
        products: [{ code: "X", name: "X", category: "Y", pricePerYear: -5 }],
      }),
    ],
  ])("rejects %s, so the template is used", (_what, reply) => {
    expect(acceptSetupReply(reply).ok).toBe(false);
  });

  it("caps a long product list instead of rejecting it", () => {
    const products = Array.from({ length: 30 }, (_, i) => ({
      code: `P${i}`,
      name: `Product ${i}`,
      category: "General",
      pricePerYear: 100,
    }));
    const setup = accepted(JSON.stringify({ stages: JSON.parse(goodReply).stages, products }));
    expect(setup.products).toHaveLength(12);
  });
});

// E12-15: onboarding can propose the organisation's sectors, with the same accept-or-template
// safety as the stages and products.
describe("proposed sectors", () => {
  const stages = () => JSON.parse(goodReply).stages as unknown;
  const accepted = (reply: unknown) => {
    const out = acceptSetupReply(JSON.stringify(reply));
    if (!out.ok) throw new Error(`rejected: ${out.reason}`);
    return setupSchema.parse(JSON.parse(out.text));
  };

  it("the template proposes the standard list", () => {
    expect(templateSetup().sectors).toEqual(DEFAULT_SECTORS.map((s) => s.name));
  });

  it("the prompt asks for sectors and names the standard ones", () => {
    const prompt = buildSetupPrompt(profile);
    expect(prompt).toContain('"sectors":["..."]');
    expect(prompt).toContain("Education & health");
  });

  it("takes the sectors Brutus proposes, trimmed, without repeats, at most 12", () => {
    const sectors = [
      " Supermarkets ",
      "Hotels",
      "hotels",
      ...Array.from({ length: 20 }, (_, i) => `S${i}`),
    ];
    const setup = accepted({ stages: stages(), sectors, products: [] });
    expect(setup.sectors?.slice(0, 3)).toEqual(["Supermarkets", "Hotels", "S0"]);
    expect(setup.sectors).toHaveLength(12);
  });

  it("keeps the standard list when the reply has no sectors", () => {
    expect(accepted({ stages: stages(), products: [] }).sectors).toEqual(templateSetup().sectors);
  });

  it.each([
    ["not a list", { sectors: "Retail" }],
    ["a name that is not text", { sectors: ["Retail", 4] }],
    ["an empty list", { sectors: [] }],
    ["a name that is too long", { sectors: ["x".repeat(41)] }],
  ])("rejects %s, so the template is used", (_what, extra) => {
    expect(acceptSetupReply(JSON.stringify({ stages: stages(), products: [], ...extra })).ok).toBe(
      false,
    );
  });
});

// E12-20: onboarding drafts recommendation rules for the products it drafts, with the same
// accept-or-template safety; the template has none, so a new organisation starts honest.
describe("drafted recommendation rules", () => {
  const base = JSON.parse(goodReply) as Record<string, unknown>;
  const accepted = (reply: unknown) => {
    const out = acceptSetupReply(JSON.stringify(reply));
    if (!out.ok) throw new Error(`rejected: ${out.reason}`);
    return setupSchema.parse(JSON.parse(out.text));
  };

  it("the template has no rules", () => {
    expect(templateSetup().rules).toEqual([]);
  });

  it("the prompt asks for rules in a fixed shape, naming only its own products", () => {
    const prompt = buildSetupPrompt(profile);
    expect(prompt).toContain('"rules":[{"has":["..."],"recommend":"...","probability":40');
    expect(prompt).toMatch(/Name only codes and categories from your product list/);
  });

  it("keeps a rule that names the drafted products, as a probability", () => {
    const setup = accepted({
      ...base,
      rules: [{ has: ["MAIZE"], recommend: "OIL", probability: 35, reason: "Maize buyers fry" }],
    });
    expect(setup.rules).toEqual([
      expect.objectContaining({ has: ["MAIZE"], recommend: "OIL", probability: 0.35 }),
    ]);
  });

  it("drops a rule naming a product Brutus did not draft", () => {
    const setup = accepted({
      ...base,
      rules: [{ has: ["FIB"], recommend: "OIL", probability: 35, reason: "Not ours" }],
    });
    expect(setup.rules).toEqual([]);
  });

  it("has no rules when the reply has none", () => {
    expect(accepted(base).rules).toEqual([]);
  });

  it("rejects rules that are not a list of objects, so the template is used", () => {
    expect(acceptSetupReply(JSON.stringify({ ...base, rules: "cross-sell" })).ok).toBe(false);
    expect(acceptSetupReply(JSON.stringify({ ...base, rules: [7] })).ok).toBe(false);
  });
});

describe("businessProfileSchema", () => {
  it("needs a description long enough to work from", () => {
    expect(businessProfileSchema.safeParse({ industry: "Food" }).success).toBe(false);
    expect(businessProfileSchema.safeParse({ industry: profile.industry }).success).toBe(true);
  });
});

describe("setupSchema", () => {
  it("refuses two products with the same code", () => {
    const setup = templateSetup();
    const product = { code: "A", name: "A", category: "C", listPrice: 100 };
    expect(setupSchema.safeParse({ ...setup, products: [product, product] }).success).toBe(false);
  });
});

describe("industry packs in onboarding (E20-08)", () => {
  it("keeps the B2B template exactly as it was", () => {
    expect(templateSetup("b2b")).toEqual(templateSetup());
    expect(templateSetup("not-a-pack")).toEqual(templateSetup());
  });

  it("gives a church its own stages and sectors when Brutus cannot help", () => {
    const setup = templateSetup("church");
    expect(setupSchema.safeParse(setup).success).toBe(true);
    expect(setup.stages.map((s) => s.name)).toEqual([
      "First visit",
      "Welcome call",
      "Small group",
      "Membership class",
      "Became a member",
      "Moved on",
    ]);
    expect(setup.sectors).toContain("Youth");
  });

  it("tells Brutus what kind of organisation it is instead of assuming a sales team", () => {
    const church = buildSetupPrompt({ ...profile, pack: "church" });
    expect(church).not.toContain("B2B sales CRM");
    expect(church).toContain("church or faith community");
    expect(church).toContain('"Visitors"');
    expect(buildSetupPrompt({ ...profile, pack: "b2b" })).toBe(buildSetupPrompt(profile));
  });
});

describe("Brutus drafts the establishment's profile (E20-12)", () => {
  const club = {
    stages: [
      { name: "Trial booked", probability: 20 },
      { name: "Trial done", probability: 50 },
      { name: "Kit ordered", probability: 80 },
    ],
    sectors: ["Under 10s", "Under 14s", "Seniors"],
    products: [],
    profile: {
      base: "custom",
      kind: "Football club",
      nouns: {
        lead: { one: "Trialist", many: "Trialists" },
        account: { one: "<x>", many: "Families" },
      },
      off: ["contracts", "quotes", "warp"],
    },
  };

  it("asks any organisation, not only a sales team, for its words and features", () => {
    const prompt = buildSetupPrompt({ company: "Kabwe Stars", industry: "A youth football club" });
    expect(prompt).toContain('"nouns"');
    expect(prompt).toContain('"off"');
    expect(prompt).toContain("keyAccounts");
    expect(prompt).not.toContain("B2B sales CRM");
  });

  it("keeps the profile's good words and drops the bad ones", () => {
    const out = acceptSetupReply(JSON.stringify(club), "ZMW", "A youth football club");
    if (!out.ok) throw new Error(out.reason);
    const setup = setupSchema.parse(JSON.parse(out.text));
    expect(setup.profile?.pack).toBe("custom");
    expect(setup.profile?.vocabulary.kind).toBe("Football club");
    expect(setup.profile?.vocabulary.nouns?.lead?.one).toBe("Trialist");
    expect(setup.profile?.vocabulary.nouns?.account).toEqual({ many: "Families" });
    expect(setup.profile?.disabledFeatures).toEqual(["contracts", "quotes"]);
  });

  it("gives the matched pack's profile when the reply has none", () => {
    const noProfile = { ...club, profile: undefined };
    const out = acceptSetupReply(JSON.stringify(noProfile), "ZMW", "Our church welcomes visitors");
    if (!out.ok) throw new Error(out.reason);
    expect(setupSchema.parse(JSON.parse(out.text)).profile?.pack).toBe("church");
  });
});

describe("Brutus names the end stages (E20-12)", () => {
  const base = {
    stages: [
      { name: "Trial booked", probability: 20 },
      { name: "Trial done", probability: 50 },
    ],
    products: [],
  };
  const names = (reply: object) => {
    const out = acceptSetupReply(JSON.stringify(reply));
    if (!out.ok) throw new Error(out.reason);
    return setupSchema
      .parse(JSON.parse(out.text))
      .stages.slice(-2)
      .map((s) => s.name);
  };
  it("uses the organisation's names for won and lost", () => {
    expect(names({ ...base, won: "Registered", lost: "Did not join" })).toEqual([
      "Registered",
      "Did not join",
    ]);
  });
  it("keeps the standard names when they are missing or break the rules", () => {
    expect(names({ ...base, won: "<b>x</b>" })).toEqual(["Closed won", "Closed lost"]);
  });
});

describe("withCorrection (E20-16)", () => {
  it("adds the admin's note to the description for a re-draft", () => {
    expect(withCorrection("A youth football club", "We also run a tuck shop")).toBe(
      "A youth football club\nAlso: We also run a tuck shop",
    );
  });
  it("is the description alone for an empty note", () => {
    expect(withCorrection("A youth football club", "   ")).toBe("A youth football club");
  });
  it("refuses a note that would take it over 600 characters", () => {
    expect(withCorrection("x".repeat(590), "a longer note here")).toBeNull();
  });
});

// E21-04: the setup draft may carry up to 8 custom fields, each checked by the custom field
// schema. A bad one is dropped, never the whole setup; the template proposes none.
describe("drafted custom fields (E21-04)", () => {
  const withFields = (customFields: unknown) =>
    acceptSetupReply(JSON.stringify({ ...JSON.parse(goodReply), customFields }));
  const fieldsOf = (r: ReturnType<typeof acceptSetupReply>) =>
    r.ok ? (JSON.parse(r.text) as { customFields?: unknown[] }).customFields : undefined;

  it("keeps fields that pass the custom field schema", () => {
    const out = withFields([
      { entity: "ACCOUNT", label: "Date of birth", type: "DATE" },
      { entity: "CONTACT", label: "Age group", type: "SELECT", options: ["Under 10", "Under 14"] },
    ]);
    expect(fieldsOf(out)).toEqual([
      { entity: "ACCOUNT", label: "Date of birth", type: "DATE", required: false, options: [] },
      {
        entity: "CONTACT",
        label: "Age group",
        type: "SELECT",
        required: false,
        options: ["Under 10", "Under 14"],
      },
    ]);
  });

  it("drops bad fields and repeats but keeps the rest of the setup", () => {
    const out = withFields([
      { entity: "INVOICE", label: "Bad entity", type: "TEXT" },
      { entity: "ACCOUNT", label: "Choice of one", type: "SELECT", options: ["Only"] },
      { entity: "ACCOUNT", label: "", type: "TEXT" },
      { entity: "ACCOUNT", label: "Parish", type: "TEXT" },
      { entity: "ACCOUNT", label: "parish", type: "TEXT" },
    ]);
    expect(out.ok).toBe(true);
    expect(fieldsOf(out)).toEqual([
      { entity: "ACCOUNT", label: "Parish", type: "TEXT", required: false, options: [] },
    ]);
  });

  it("keeps at most 8, and none when the reply sends something that is not a list", () => {
    const many = Array.from({ length: 12 }, (_, i) => ({
      entity: "ACCOUNT",
      label: `Field ${i + 1}`,
      type: "TEXT",
    }));
    expect(fieldsOf(withFields(many))).toHaveLength(8);
    expect(fieldsOf(withFields("lots"))).toEqual([]);
  });

  it("the template and the prompt", () => {
    expect(templateSetup().customFields ?? []).toEqual([]);
    expect(buildSetupPrompt(profile)).toMatch(/custom fields/i);
  });
});

// E21-03: Brutus proposes the dashboard's figures; only catalogue ones are kept.
describe("drafted dashboard figures (E21-03)", () => {
  const kpisOf = (kpis: unknown) => {
    const r = acceptSetupReply(JSON.stringify({ ...JSON.parse(goodReply), kpis }));
    return r.ok ? (JSON.parse(r.text) as { kpis?: string[] }).kpis : "refused";
  };

  it("keeps catalogue figures in Brutus's order, once, up to six", () => {
    expect(kpisOf(["attendance", "newLeads", "made-up", "attendance"])).toEqual([
      "attendance",
      "newLeads",
    ]);
    expect(
      kpisOf(["arr", "pipeline", "forecast", "winRate", "cycle", "newLeads", "revenue"]),
    ).toHaveLength(6);
  });

  it("leaves the pack's default when none is usable", () => {
    expect(kpisOf(["nonsense"])).toBeUndefined();
    expect(kpisOf(undefined)).toBeUndefined();
    expect(buildSetupPrompt(profile)).toMatch(/figures for its dashboard/);
  });
});

// ---------------------------------------------------------------- the setup chat's replies

describe("acceptFigures", () => {
  const names = {
    stages: ["Application", "Interview"],
    groups: ["Postgraduate"],
    products: [{ code: "BSCN", name: "BSc Nursing" }],
  };

  it("keeps catalogue figures and figures naming the setup's own stage, group or offering", () => {
    expect(
      acceptFigures(
        ["stage: interview", "newLeads", "sector:Postgraduate", "product:BSc Nursing"],
        names,
      ),
    ).toEqual(["stage:Interview", "newLeads", "group:Postgraduate", "offer:BSCN"]);
  });

  it("drops a figure about something that is not set up, repeats and anything past six", () => {
    expect(
      acceptFigures(["stage:Graduation", "group:Alumni", "offer:MBA", 7, "made up"], names),
    ).toEqual([]);
    expect(
      acceptFigures(["newLeads", "newLeads", "stage:Interview", "STAGE:interview"], names),
    ).toEqual(["newLeads", "stage:Interview"]);
    expect(
      acceptFigures(
        ["newLeads", "arr", "pipeline", "winRate", "cycle", "forecast", "stage:Interview"],
        names,
      ),
    ).toHaveLength(6);
    expect(acceptFigures("newLeads", names)).toEqual([]);
  });
});

describe("cleanSay", () => {
  it("keeps one short plain sentence, without markup", () => {
    expect(cleanSay("  A **stage** is one step on the way to enrolling.  ")).toBe(
      "A stage is one step on the way to enrolling.",
    );
  });

  it("drops anything with a link, a figure, a percentage, or that runs on", () => {
    expect(cleanSay("See https://example.com for more.")).toBeUndefined();
    expect(cleanSay("You will win 40% more.")).toBeUndefined();
    expect(cleanSay("That costs 1500 a year.")).toBeUndefined();
    expect(cleanSay("One. Two. Three. Four.")).toBeUndefined();
    expect(cleanSay("x".repeat(241))).toBeUndefined();
    expect(cleanSay("")).toBeUndefined();
    expect(cleanSay(12)).toBeUndefined();
  });
});

describe("the setup chat's reply", () => {
  const setup = () => {
    const checked = acceptSetupReply(goodReply, "ZMW", profile.industry);
    if (!checked.ok) throw new Error(checked.reason);
    return setupSchema.parse(JSON.parse(checked.text));
  };

  it("hands Brutus the setup so far in the shape it replies in, so its own reply reads back", () => {
    const again = acceptSetupReply(
      JSON.stringify(setupAsReply(setup(), "ZMW")),
      "ZMW",
      profile.industry,
    );
    expect(again.ok).toBe(true);
    if (!again.ok) return;
    const back = setupSchema.parse(JSON.parse(again.text));
    expect(back.stages).toEqual(setup().stages);
    expect(back.products).toEqual(setup().products);
  });

  it("asks for a change with the setup so far and the admin's own words", () => {
    const prompt = buildRevisePrompt({ profile, setup: setup(), ask: 'call them "outlets"' });
    expect(prompt).toContain("This is the setup so far");
    expect(prompt).toContain("Sampling");
    expect(prompt).toContain("\"call them 'outlets'\"");
    expect(prompt).toContain('"say"');
    expect(prompt).not.toContain("website");
  });

  it("gives Brutus the website's text, capped, and tells it to use only that", () => {
    const prompt = buildRevisePrompt({
      profile,
      setup: setup(),
      site: { host: "kafuevalley.example", text: "Maize meal. ".repeat(2000) },
    });
    expect(prompt).toContain("kafuevalley.example");
    expect(prompt).toContain("Use only what the text says");
    expect(prompt.split("Maize meal.").length - 1).toBe(MAX_SITE_TEXT / 12);
  });

  it("returns the checked setup with Brutus's sentence, and without one that fails the check", () => {
    const withSay = (say: string) =>
      acceptChatReply(JSON.stringify({ ...JSON.parse(goodReply), say }), "ZMW", profile.industry);
    const good = withSay("Done, I kept the rest as it was.");
    expect(good.ok && JSON.parse(good.text).say).toBe("Done, I kept the rest as it was.");
    const bad = withSay("Visit www.example.com now");
    expect(bad.ok && "say" in JSON.parse(bad.text)).toBe(false);
    expect(bad.ok && JSON.parse(bad.text).setup.stages.length).toBeGreaterThan(2);
    expect(acceptChatReply("not json").ok).toBe(false);
  });
});
