import { describe, expect, it } from "vitest";

import { resolveVocabulary } from "@/modules/industry/service";

import {
  STARTER_REPORTS,
  aggregate,
  applyFilters,
  checkDefinition,
  fieldLabel,
  fieldOf,
  filterValueLabel,
  formatCell,
  formatMeasure,
  groupLabel,
  measureLabel,
  opsFor,
  parseDefinition,
  reportCsv,
  runOnRows,
  sourceLabel,
} from "./service";
import { definitionSchema, type ReportRow, type ReportSource } from "./types";

// E17-07: a report is a source, columns, filters, a group and a measure, checked against fixed fields.
const deals: ReportRow[] = [
  {
    name: "Fibre A",
    account: "Kafue Mills",
    stage: "QUALIFY",
    amount: 100_000,
    closeDate: "2031-01-10",
  },
  {
    name: "Fibre B",
    account: "Kafue Mills",
    stage: "QUALIFY",
    amount: 300_000,
    closeDate: "2031-02-03",
  },
  {
    name: "Tower C",
    account: "Mwela Agro",
    stage: "CLOSED_WON",
    amount: 500_000,
    closeDate: "2031-01-20",
  },
  { name: "Link D", account: "Mwela Agro", stage: "CLOSED_LOST", amount: null, closeDate: null },
];
const def = (raw: Record<string, unknown>) => definitionSchema.parse({ source: "deals", ...raw });

describe("checking a definition", () => {
  it("accepts every starter report", () => {
    for (const r of STARTER_REPORTS) expect(checkDefinition(r.definition)).toEqual([]);
  });

  it("names unknown columns, bad filters, bad groups and measures", () => {
    const errors = checkDefinition(
      def({
        columns: ["name", "secret"],
        filters: [
          { field: "grade", op: "contains", value: "W" },
          { field: "amount", op: "gte", value: "lots" },
          { field: "grade", op: "is", value: "NOPE" },
        ],
        groupBy: "amount",
        measure: { fn: "sum", field: "name" },
        view: "bar",
      }),
    );
    expect(errors).toEqual([
      "There is no secret column on deals.",
      'Grade can\'t be filtered with "contains".',
      "Amount needs a number.",
      "NOPE is not a Grade.",
      "Group by a text, choice or date field.",
      "A sum or an average needs a number or money field.",
    ]);
  });

  it("a chart needs a group; no columns means the first five", () => {
    expect(checkDefinition(def({ view: "line" }))).toEqual(["A chart needs a group."]);
    expect(parseDefinition({ source: "deals" }).columns).toEqual([
      "name",
      "account",
      "stage",
      "grade",
      "sector",
    ]);
    expect(() => parseDefinition({ source: "payroll" })).toThrow("Pick what the report is about.");
  });
});

describe("running", () => {
  it("filters (money in kwacha, text ignoring case) and pages", () => {
    const r = runOnRows(
      deals,
      def({
        columns: ["name", "amount"],
        filters: [
          { field: "amount", op: "gte", value: "2000" },
          { field: "account", op: "contains", value: "kafue" },
        ],
      }),
    );
    expect(r.rows).toEqual([{ name: "Fibre B", amount: 300_000 }]);
    expect(r.total).toBe(1);
    expect(r.groups).toBeNull();
    expect(r.capped).toBe(false);
  });

  it("sums by stage biggest first, and by month oldest first", () => {
    expect(
      aggregate(deals, def({ groupBy: "stage", measure: { fn: "sum", field: "amount" } })),
    ).toEqual([
      { key: "CLOSED_WON", label: "CLOSED_WON", value: 500_000, count: 1 },
      { key: "QUALIFY", label: "QUALIFY", value: 400_000, count: 2 },
      { key: "CLOSED_LOST", label: "CLOSED_LOST", value: 0, count: 1 },
    ]);
    const months = aggregate(
      deals,
      def({ groupBy: "closeDate", measure: { fn: "avg", field: "amount" } }),
    );
    expect(months.map((g) => [g.label, g.value])).toEqual([
      ["Not set", 0],
      ["2031-01", 300_000],
      ["2031-02", 300_000],
    ]);
  });

  it("CSV holds every matching row, or the groups", () => {
    expect(
      reportCsv(
        deals,
        def({
          columns: ["name", "stage"],
          filters: [{ field: "stage", op: "not", value: "CLOSED_WON" }],
        }),
      ),
    ).toBe("Deal,Stage\r\nFibre A,QUALIFY\r\nFibre B,QUALIFY\r\nLink D,CLOSED_LOST\r\n");
    expect(reportCsv(deals, def({ groupBy: "account" }))).toBe(
      "Account,Count,Records\r\nKafue Mills,2,2\r\nMwela Agro,2,2\r\n",
    );
  });
});

describe("filters by kind", () => {
  it("dates compare by day; blanks never match a date", () => {
    const rows = deals;
    const f = (op: string, value: string) =>
      applyFilters(rows, def({ filters: [{ field: "closeDate", op, value }] })).map((r) => r.name);
    expect(f("is", "2031-01-10")).toEqual(["Fibre A"]);
    expect(f("gte", "2031-01-20")).toEqual(["Fibre B", "Tower C"]);
    expect(f("lte", "2031-01-20")).toEqual(["Fibre A", "Tower C"]);
  });

  it("numbers: is, not (blank counts as not), at most", () => {
    const f = (op: string, value: string) =>
      applyFilters(deals, def({ filters: [{ field: "amount", op, value }] })).map((r) => r.name);
    expect(f("is", "1000")).toEqual(["Fibre A"]);
    expect(f("not", "1000")).toEqual(["Fibre B", "Tower C", "Link D"]);
    expect(f("lte", "3000")).toEqual(["Fibre A", "Fibre B"]);
    expect(
      applyFilters(deals, def({ filters: [{ field: "name", op: "is", value: "fibre a" }] })),
    ).toHaveLength(1);
    expect(
      applyFilters(deals, def({ filters: [{ field: "name", op: "not", value: "Fibre A" }] })),
    ).toHaveLength(3);
  });

  it("checks each kind's operators and values", () => {
    expect(opsFor({ key: "x", label: "X", kind: "date" })).toEqual(["is", "gte", "lte"]);
    expect(
      checkDefinition(
        def({
          filters: [
            { field: "nope", op: "is", value: "" },
            { field: "closeDate", op: "is", value: "next week" },
          ],
          groupBy: "nope",
        }),
      ),
    ).toEqual([
      "There is no nope to filter deals by.",
      "Close date needs a date (YYYY-MM-DD).",
      "Group by a text, choice or date field.",
    ]);
    expect(checkDefinition(def({ filters: [{ field: "grade", op: "is", value: "" }] }))).toEqual([
      "Blank is not a Grade.",
    ]);
  });
});

describe("display and paging", () => {
  it("formats cells and measures for people", () => {
    expect(formatCell({ kind: "money" }, 123456)).toBe("K1,235");
    expect(formatCell({ kind: "date" }, "2031-01-10T00:00:00.000Z")).toBe("10 Jan 2031");
    expect(formatCell({ kind: "enum" }, "CLOSED_WON")).toBe("Closed won");
    expect(formatCell({ kind: "text" }, null)).toBe("-");
    expect(formatCell({ kind: "number" }, 7)).toBe("7");
    expect(
      formatMeasure(def({ groupBy: "stage", measure: { fn: "sum", field: "amount" } }), 100),
    ).toBe("K1");
    expect(formatMeasure(def({ groupBy: "stage" }), 1200)).toBe("1,200");
  });

  it("pages 50 rows at a time and keeps the page in range; a full read is capped", () => {
    const many = Array.from({ length: 120 }, (_, i) => ({
      name: `D${i}`,
      stage: "QUALIFY",
      amount: i,
    }));
    const r = runOnRows(many, def({ columns: ["name"] }), 9);
    expect([r.page, r.pageCount, r.rows.length]).toEqual([3, 3, 20]);
    expect(runOnRows(many, def({ columns: ["name"] }), 0).page).toBe(1);
    expect(runOnRows(many, def({ columns: ["name"] }), 1, { capped: true }).capped).toBe(true);
  });

  it("CSV of a sum names the measure", () => {
    expect(
      reportCsv(deals, def({ groupBy: "stage", measure: { fn: "sum", field: "amount" } })).split(
        "\r\n",
      )[0],
    ).toBe("Stage,sum of amount,Records");
  });

  it("a definition that fails the shape check says why", () => {
    expect(() => parseDefinition({ source: "deals", columns: Array(13).fill("name") })).toThrow(
      "Up to 12 columns.",
    );
    expect(() => parseDefinition({ source: "deals", columns: ["secret"] })).toThrow(
      "There is no secret column on deals.",
    );
  });
});

describe("deal values that are counts (E21-02)", () => {
  const unit = { one: "Member", many: "Members" };
  const money = { currency: "ZMW", unit };

  it("shows a deal amount as a count and leaves other money alone", () => {
    expect(formatCell({ kind: "money", deal: true }, 12, money)).toBe("12 members");
    expect(formatCell({ kind: "money" }, 25_000_000, money)).toBe(
      formatCell({ kind: "money" }, 25_000_000, "ZMW"),
    );
  });

  it("filters a count as the number typed, not minor units", () => {
    const rows = [{ amount: 12 }, { amount: 3 }];
    const def = {
      source: "deals" as const,
      columns: ["amount"],
      filters: [{ field: "amount", op: "gte" as const, value: "10" }],
      groupBy: null,
      measure: { fn: "sum" as const, field: "amount" },
      view: "table" as const,
      pinned: false,
    };
    expect(applyFilters(rows, def, money)).toEqual([{ amount: 12 }]);
    expect(formatMeasure(def, 15, money)).toBe("15 members");
  });
});

// Page review: the chart's axis is compact (K60M, not K60,000,000), a stored key reads in the
// organisation's words (its stage names, not DISCOVER), and dates read "10 Jan 2031".
describe("reading a report in the organisation's words", () => {
  const sumByStage = def({
    groupBy: "stage",
    measure: { fn: "sum", field: "amount" },
    view: "bar",
  });
  const labels = { stage: { QUALIFY: "Sounding out", CLOSED_WON: "Signed" } };
  const stage = { key: "stage", kind: "text" as const };

  it("shows money on a chart's axis compact, and exact everywhere else", () => {
    expect(formatMeasure(sumByStage, 6_000_000_000, "ZMW", { compact: true })).toBe("K60M");
    expect(formatMeasure(sumByStage, 1_500_000_000, "ZMW", { compact: true })).toBe("K15M");
    expect(formatMeasure(sumByStage, 6_000_000_000, "ZMW")).toBe("K60,000,000");
    const members = { currency: "ZMW", unit: { one: "Member", many: "Members" } };
    expect(formatMeasure(sumByStage, 1_500, members, { compact: true })).toBe("1.5k members");
    expect(formatMeasure(def({ groupBy: "stage" }), 1200, "ZMW", { compact: true })).toBe("1,200");
  });

  it("names a stage as the organisation does, in cells and groups", () => {
    expect(formatCell(stage, "QUALIFY", "ZMW", labels)).toBe("Sounding out");
    expect(groupLabel(stage, "CLOSED_WON", "ZMW", labels)).toBe("Signed");
    expect(groupLabel(stage, "", "ZMW", labels)).toBe("Not set");
    // A key with no name is shown as stored; other text is never touched.
    expect(groupLabel(stage, "PROPOSE", "ZMW", labels)).toBe("PROPOSE");
    expect(formatCell({ key: "account", kind: "text" }, "QUALIFY Ltd", "ZMW", labels)).toBe(
      "QUALIFY Ltd",
    );
    expect(groupLabel({ key: "grade", kind: "enum" }, "GOLD")).toBe("Gold");
  });

  it("writes a date as 10 Jan 2031 and a month group as Jan 2031", () => {
    expect(formatCell({ kind: "date" }, "2031-01-10")).toBe("10 Jan 2031");
    expect(groupLabel({ kind: "date" }, "2031-01")).toBe("Jan 2031");
    expect(groupLabel({ kind: "date" }, "2030-12")).toBe("Dec 2030");
  });

  it("reads a filter in the same words", () => {
    expect(filterValueLabel(fieldOf("deals", "stage"), "CLOSED_WON", labels)).toBe("Signed");
    expect(filterValueLabel(fieldOf("deals", "stage"), "CLOSED_LOST", labels)).toBe("closed lost");
    expect(filterValueLabel(fieldOf("deals", "grade"), "GOLD")).toBe("gold");
    expect(filterValueLabel(fieldOf("deals", "closeDate"), "2031-01-10")).toBe("10 Jan 2031");
    expect(filterValueLabel(undefined, "Kafue")).toBe("kafue");
  });
});

// Page review: a report's sources and fields read in the organisation's words, checked as two
// unlike packs; with no organisation the table keeps its own words.
describe("sources and fields in the organisation's words", () => {
  const school = resolveVocabulary("school");
  const b2b = resolveVocabulary("b2b");
  const label = (source: ReportSource, key: string, v?: typeof school) =>
    fieldLabel(source, fieldOf(source, key)!, v);

  it("names each source after the organisation's record", () => {
    expect(sourceLabel("leads", school)).toBe("Enquiries");
    expect(sourceLabel("deals", school)).toBe("Admissions");
    expect(sourceLabel("accounts", school)).toBe("Families");
    expect(sourceLabel("activities", school)).toBe("Activities");
    expect(sourceLabel("contracts", school)).toBe("Enrolment agreements");
    expect(sourceLabel("deals", b2b)).toBe("Opportunities");
    expect(sourceLabel("activities", b2b)).toBe("Engagements");
    expect(sourceLabel("quotes", school)).toBe("Quotes");
    expect(sourceLabel("deals")).toBe("Deals");
  });

  it("names the fields that are records in its words and leaves the others", () => {
    expect(label("deals", "name", school)).toBe("Admission");
    expect(label("deals", "account", school)).toBe("Family");
    expect(label("deals", "sector", school)).toBe("Section");
    expect(label("leads", "company", school)).toBe("Family");
    expect(label("leads", "contactName", school)).toBe("Parent");
    expect(label("activities", "title", school)).toBe("Activity");
    expect(label("contracts", "title", school)).toBe("Enrolment agreement");
    expect(label("quotes", "deal", school)).toBe("Admission");
    expect(label("leads", "company", b2b)).toBe("Company");
    expect(label("deals", "name", b2b)).toBe("Opportunity");
    expect(label("deals", "amount", school)).toBe("Amount");
    expect(label("deals", "name")).toBe("Deal");
  });

  it("says what a report measures in the same words", () => {
    const sum = def({ groupBy: "account", measure: { fn: "sum", field: "amount" } });
    expect(measureLabel(sum, school)).toBe("Sum of amount");
    expect(measureLabel(def({ groupBy: "account" }), school)).toBe("Count");
  });

  it("writes the CSV headers in the organisation's words", () => {
    const header = (d: ReturnType<typeof def>) =>
      reportCsv(deals, d, "ZMW", school).split("\r\n")[0];
    expect(header(def({ columns: ["name", "account"] }))).toBe("Admission,Family");
    expect(header(def({ groupBy: "account", measure: { fn: "sum", field: "amount" } }))).toMatch(
      /^Family,/,
    );
  });
});
