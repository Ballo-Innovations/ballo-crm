import { describe, expect, it } from "vitest";

import {
  EMPTY_SHEET,
  SHEET_SECTIONS,
  completeness,
  searchSheets,
  searchWords,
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
