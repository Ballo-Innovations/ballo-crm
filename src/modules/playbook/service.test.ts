import { describe, expect, it } from "vitest";

import {
  cleanQuestions,
  guideFor,
  matchObjections,
  objectionFits,
  queryWords,
  questionsOf,
  specificity,
  type ObjectionCore,
} from "./service";
import { discoveryAnswerSchema, guideInputSchema, objectionInputSchema } from "./types";

const o = (over: Partial<ObjectionCore> & { id: string; text: string }): ObjectionCore => ({
  answer: "An answer.",
  productCode: null,
  sector: null,
  ...over,
});

const objections = [
  o({ id: "any", text: "We already have a provider.", answer: "When does it end?" }),
  o({
    id: "fib",
    text: "Your price is too high.",
    answer: "Compare downtime.",
    productCode: "FIB",
  }),
  o({ id: "bank", text: "Head office decides.", answer: "Let us help.", sector: "BANKING" }),
  o({
    id: "fib-bank",
    text: "The price is over our branch budget.",
    answer: "Start with fewer branches.",
    productCode: "FIB",
    sector: "BANKING",
  }),
  o({ id: "cloud", text: "Data must stay in Zambia.", answer: "It does.", productCode: "CLOUD" }),
];

describe("which objections fit a deal (E15-08)", () => {
  it("fits untied objections everywhere and tied ones only on a matching product and sector", () => {
    const bankFibre = { productCodes: ["FIB", "VOICE"], sector: "BANKING" as const };
    const retailCloud = { productCodes: ["CLOUD"], sector: "RETAIL" as const };
    const fits = (ctx: typeof bankFibre | typeof retailCloud) =>
      objections.filter((x) => objectionFits(x, ctx)).map((x) => x.id);
    expect(fits(bankFibre)).toEqual(["any", "fib", "bank", "fib-bank"]);
    expect(fits(retailCloud)).toEqual(["any", "cloud"]);
    expect(objectionFits(objections[2]!, { productCodes: [], sector: null })).toBe(false);
  });

  it("ranks product and sector over product over sector over neither", () => {
    expect(objections.map(specificity)).toEqual([0, 2, 1, 3, 2]);
    const ranked = matchObjections(objections, "", { productCodes: ["FIB"], sector: "BANKING" });
    expect(ranked.map((x) => x.id)).toEqual(["fib-bank", "fib", "bank", "any"]);
  });
});

describe("objection search", () => {
  it("needs every word, in the objection or its answer, and ranks the objection's own words first", () => {
    expect(matchObjections(objections, "price").map((x) => x.id)).toEqual(["fib-bank", "fib"]);
    expect(matchObjections(objections, "price branches").map((x) => x.id)).toEqual(["fib-bank"]);
    // "downtime" is only in an answer; "high" in the objection.
    expect(matchObjections(objections, "downtime").map((x) => x.id)).toEqual(["fib"]);
    expect(matchObjections(objections, "price nothing")).toEqual([]);
  });

  it("with no words lists everything alphabetically, and ignores case and accents", () => {
    expect(matchObjections(objections, " ").map((x) => x.id)).toEqual([
      "cloud",
      "bank",
      "fib-bank",
      "any",
      "fib",
    ]);
    expect(matchObjections(objections, "ZÁMBIA").map((x) => x.id)).toEqual(["cloud"]);
    expect(queryWords("a, b")).toEqual([]);
  });

  it("with a deal, searches only what fits it", () => {
    const ctx = { productCodes: ["CLOUD"], sector: "RETAIL" as const };
    expect(matchObjections(objections, "price", ctx)).toEqual([]);
    expect(matchObjections(objections, "provider", ctx).map((x) => x.id)).toEqual(["any"]);
  });
});

describe("discovery guides", () => {
  const guides = [
    {
      id: "g1",
      productCode: "FIB",
      stageKey: "DISCOVER" as const,
      questions: ["Speed?", "Sites?"],
    },
    {
      id: "g2",
      productCode: "VOICE",
      stageKey: "DISCOVER" as const,
      questions: ["sites?", "Calls?"],
    },
    { id: "g3", productCode: "FIB", stageKey: "PROPOSE" as const, questions: ["Term?"] },
  ];

  it("asks each product's questions for the deal's stage, in product order, once each", () => {
    expect(guideFor(guides, ["FIB", "VOICE"], "DISCOVER")).toEqual([
      { question: "Speed?", guideId: "g1", productCode: "FIB" },
      { question: "Sites?", guideId: "g1", productCode: "FIB" },
      { question: "Calls?", guideId: "g2", productCode: "VOICE" },
    ]);
    expect(guideFor(guides, ["VOICE", "FIB"], "DISCOVER")[0]!.productCode).toBe("VOICE");
    expect(guideFor(guides, ["FIB"], "PROPOSE").map((q) => q.question)).toEqual(["Term?"]);
  });

  it("has nothing for a stage, product or deal without a guide", () => {
    expect(guideFor(guides, ["FIB"], "NEGOTIATE")).toEqual([]);
    expect(guideFor(guides, ["COLO"], "DISCOVER")).toEqual([]);
    expect(guideFor(guides, [], "DISCOVER")).toEqual([]);
  });

  it("reads questions from storage, trimmed, without blanks or repeats", () => {
    expect(questionsOf(null)).toEqual([]);
    expect(questionsOf([" Speed? ", "", 3, "speed?", "Sites?"])).toEqual(["Speed?", "Sites?"]);
    expect(cleanQuestions(["  ", "A"])).toEqual(["A"]);
  });
});

describe("forms", () => {
  it("an objection needs the words and the answer; product and sector are optional", () => {
    const bad = objectionInputSchema.safeParse({ text: " ", answer: "" });
    expect(bad.success).toBe(false);
    expect(
      objectionInputSchema.parse({ text: "Too dear", answer: "Ok", productCode: "", sector: "" }),
    ).toMatchObject({ productCode: null, sector: null });
    expect(
      objectionInputSchema.safeParse({ text: "x", answer: "y", sector: "not a sector" }).success,
    ).toBe(false);
  });

  it("a guide is for an open stage, its questions cleaned", () => {
    expect(
      guideInputSchema.safeParse({ productCode: "FIB", stageKey: "CLOSED_WON", questions: [] })
        .success,
    ).toBe(false);
    expect(
      guideInputSchema.parse({
        productCode: "FIB",
        stageKey: "DISCOVER",
        questions: ["a", " a ", ""],
      }).questions,
    ).toEqual(["a"]);
  });

  it("an answer may be blank (asked, nothing noted) but needs its question", () => {
    expect(discoveryAnswerSchema.parse({ question: "Speed?" })).toMatchObject({ answer: "" });
    expect(discoveryAnswerSchema.safeParse({ question: "", answer: "x" }).success).toBe(false);
  });
});
