import { describe, expect, it } from "vitest";

import {
  EMPTY_SHEET,
  SHEET_SECTIONS,
  catalogueIntro,
  completeness,
  searchSheets,
  searchWords,
  sheetProgress,
  sheetsIntro,
  sheetsSummary,
  specsOf,
  type SearchableSheet,
} from "./service";
import { knowledgeInputSchema } from "./types";

const sheet = (
  over: Partial<SearchableSheet> & { code: string; name: string },
): SearchableSheet => ({
  ...EMPTY_SHEET,
  category: "Connectivity",
  ...over,
});

describe("completeness (E15-02)", () => {
  it("an empty sheet is 0 of 8 with every section missing", () => {
    const c = completeness(EMPTY_SHEET);
    expect(c).toEqual({ done: 0, total: 8, missing: SHEET_SECTIONS.map((s) => s.label) });
  });

  it("counts a section once it has text or at least one row; blanks do not count", () => {
    const c = completeness({
      ...EMPTY_SHEET,
      summary: "A fibre line",
      audience: "   ",
      benefits: ["Fast"],
      faqs: [{ question: "How long?", answer: "Two weeks." }],
    });
    expect(c.done).toBe(3);
    expect(c.missing).toEqual([
      "Who it is for",
      "Technical specs",
      "Service level",
      "Prerequisites",
      "Availability and coverage",
    ]);
  });

  it("reads only well-formed spec rows from storage", () => {
    expect(specsOf(null)).toEqual([]);
    expect(
      specsOf([{ name: "Speed", value: "1 Gbps" }, { name: "", value: "x" }, 3, { name: 1 }]),
    ).toEqual([{ name: "Speed", value: "1 Gbps" }]);
  });
});

describe("search ranking", () => {
  const sheets = [
    sheet({
      code: "FIB",
      name: "Dedicated Fibre Internet",
      summary: "An uncontended fibre line to the building.",
      faqs: [{ question: "Is there a data cap?", answer: "No cap." }],
    }),
    sheet({
      code: "BACKUP",
      name: "Backup as a Service",
      summary: "Daily backup to our data centre.",
      faqs: [{ question: "Can ransomware delete backups?", answer: "No, copies are locked." }],
    }),
    sheet({
      code: "COLO",
      name: "Colocation (rack)",
      summary: "Space for servers.",
      specs: [{ name: "Handover", value: "Single-mode fibre cross-connect" }],
    }),
  ];

  it("ranks a name match above the same word in the fine print", () => {
    const hits = searchSheets(sheets, "fibre");
    expect(hits.map((h) => h.code)).toEqual(["FIB", "COLO"]);
    expect(hits[0]!.where).toBe("Name");
    expect(hits[1]!.where).toBe("Technical specs");
  });

  it("finds a sheet by its common questions and shows the match in context", () => {
    const [hit] = searchSheets(sheets, "ransomware");
    expect(hit).toMatchObject({ code: "BACKUP", where: "Common questions" });
    expect(hit!.snippet).toContain("ransomware");
  });

  it("needs every word somewhere on the sheet", () => {
    expect(searchSheets(sheets, "fibre ransomware")).toEqual([]);
    expect(searchSheets(sheets, "data cap").map((h) => h.code)).toEqual(["FIB"]);
  });

  it("puts an exact name first, ignores case and accents, and short or empty queries", () => {
    expect(searchSheets(sheets, "backup as a service")[0]!.code).toBe("BACKUP");
    expect(searchSheets(sheets, "FIBRÉ").map((h) => h.code)).toContain("FIB");
    expect(searchSheets(sheets, " ")).toEqual([]);
    expect(searchWords("a b")).toEqual([]);
  });
});

describe("the sheet form", () => {
  it("drops blank rows and refuses half-filled ones", () => {
    const ok = knowledgeInputSchema.parse({
      benefits: ["Fast", ""],
      specs: [{ name: "", value: "" }],
      faqs: [{ question: "Q?", answer: "A." }],
    });
    expect(ok.benefits).toEqual(["Fast"]);
    expect(ok.specs).toEqual([]);
    expect(ok.faqs).toHaveLength(1);
    const bad = knowledgeInputSchema.safeParse({ faqs: [{ question: "Q?", answer: "" }] });
    expect(bad.success).toBe(false);
    const half = knowledgeInputSchema.safeParse({ specs: [{ name: "Speed", value: "" }] });
    expect(half.success).toBe(false);
  });
});

// Page review (Accounts, Products, Sheets): completeness reads as a small bar with a short
// label, unfinished sheets offer the next step to the people who write them, and one line says
// what the sheets are for next to Catalogue and prices.
describe("sheet progress in the list", () => {
  it("gives the bar its share and a short label", () => {
    expect(sheetProgress({ done: 3, total: 8 }, true)).toEqual({
      share: 0.375,
      label: "3 of 8 written",
      finished: false,
      action: "Write the rest",
    });
    expect(sheetProgress({ done: 8, total: 8 }, true)).toEqual({
      share: 1,
      label: "All 8 written",
      finished: true,
      action: null,
    });
  });

  it("a sheet nobody started says so and offers to write it", () => {
    expect(sheetProgress({ done: 0, total: 8 }, true)).toMatchObject({
      share: 0,
      label: "Not written yet",
      finished: false,
      action: "Write this sheet",
    });
  });

  it("offers no writing step to someone who only reads the sheets", () => {
    expect(sheetProgress({ done: 3, total: 8 }, false).action).toBeNull();
    expect(sheetProgress({ done: 0, total: 8 }, false).action).toBeNull();
  });

  it("never draws more than a full bar or divides by zero", () => {
    expect(sheetProgress({ done: 9, total: 8 }, true).share).toBe(1);
    expect(sheetProgress({ done: 0, total: 0 }, true)).toMatchObject({ share: 0, finished: false });
  });
});

describe("the line above the sheets", () => {
  const of = (...done: number[]) => done.map((d) => ({ completeness: { done: d, total: 8 } }));
  const products = { one: "product", many: "products" };

  it("counts the finished sheets and the ones left to finish", () => {
    expect(sheetsSummary(of(8, 8, 3, 0), products)).toBe(
      "4 products: 2 fully written, 2 to finish",
    );
  });

  it("says when every sheet is written, or none is", () => {
    expect(sheetsSummary(of(8, 8), products)).toBe("2 products, every sheet fully written");
    expect(sheetsSummary(of(8), products)).toBe("1 product, fully written");
    expect(sheetsSummary(of(3), products)).toBe("1 product, not fully written yet");
    expect(sheetsSummary(of(0, 3), products)).toBe("2 products, none fully written yet");
  });

  it("has a line for a catalogue with nothing in it", () => {
    expect(sheetsSummary([], products)).toBe("No products yet");
  });

  it("uses the organisation's own word", () => {
    expect(sheetsSummary(of(8, 2), { one: "programme", many: "programmes" })).toBe(
      "2 programmes: 1 fully written, 1 to finish",
    );
  });
});

describe("what the sheets are for", () => {
  it("tells sheets from prices for those who can open the catalogue", () => {
    expect(sheetsIntro("product", true)).toBe(
      "Sheets are what your team and Brutus know about each product: what it is, who it is for and the questions people ask. Prices are set in Catalogue and prices.",
    );
  });

  it("leaves the catalogue out for everyone else, in the organisation's words", () => {
    expect(sheetsIntro("ministry", false)).toBe(
      "Sheets are what your team and Brutus know about each ministry: what it is, who it is for and the questions people ask.",
    );
  });
});

describe("what the catalogue is for", () => {
  it("says prices live there and the rest in the sheets", () => {
    expect(catalogueIntro("product", true)).toBe(
      "Catalogue and prices sets each product's list price and how far it may be discounted. What a product is and who it is for go in its sheet.",
    );
    expect(catalogueIntro("service", false)).toBe(
      "Catalogue and prices sets each service's list price. What a service is and who it is for go in its sheet.",
    );
    expect(catalogueIntro("input", false)).toContain("What an input is");
  });
});
