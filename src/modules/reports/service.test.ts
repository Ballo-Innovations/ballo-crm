import { describe, expect, it } from "vitest";

import {
  STARTER_REPORTS,
  aggregate,
  checkDefinition,
  parseDefinition,
  reportCsv,
  runOnRows,
} from "./service";
import { definitionSchema, type ReportRow } from "./types";

// E17-07: a report is a source, columns, filters, a group and a measure, checked against fixed fields.
const deals: ReportRow[] = [
  { name: "Fibre A", account: "Kafue Mills", stage: "QUALIFY", amount: 100_000, closeDate: "2031-01-10" },
  { name: "Fibre B", account: "Kafue Mills", stage: "QUALIFY", amount: 300_000, closeDate: "2031-02-03" },
  { name: "Tower C", account: "Mwela Agro", stage: "CLOSED_WON", amount: 500_000, closeDate: "2031-01-20" },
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
          { field: "stage", op: "contains", value: "W" },
          { field: "amount", op: "gte", value: "lots" },
          { field: "stage", op: "is", value: "NOPE" },
        ],
        groupBy: "amount",
        measure: { fn: "sum", field: "name" },
        view: "bar",
      }),
    );
    expect(errors).toEqual([
      "There is no secret column on deals.",
      'Stage can\'t be filtered with "contains".',
      "Amount needs a number.",
      "NOPE is not a Stage.",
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
    expect(aggregate(deals, def({ groupBy: "stage", measure: { fn: "sum", field: "amount" } }))).toEqual([
      { key: "CLOSED_WON", label: "CLOSED_WON", value: 500_000, count: 1 },
      { key: "QUALIFY", label: "QUALIFY", value: 400_000, count: 2 },
      { key: "CLOSED_LOST", label: "CLOSED_LOST", value: 0, count: 1 },
    ]);
    const months = aggregate(deals, def({ groupBy: "closeDate", measure: { fn: "avg", field: "amount" } }));
    expect(months.map((g) => [g.label, g.value])).toEqual([
      ["Not set", 0],
      ["2031-01", 300_000],
      ["2031-02", 300_000],
    ]);
  });

  it("CSV holds every matching row, or the groups", () => {
    expect(reportCsv(deals, def({ columns: ["name", "stage"], filters: [{ field: "stage", op: "not", value: "CLOSED_WON" }] }))).toBe(
      "Deal,Stage\r\nFibre A,QUALIFY\r\nFibre B,QUALIFY\r\nLink D,CLOSED_LOST\r\n",
    );
    expect(reportCsv(deals, def({ groupBy: "account" }))).toBe("Account,Count,Records\r\nKafue Mills,2,2\r\nMwela Agro,2,2\r\n");
  });
});
