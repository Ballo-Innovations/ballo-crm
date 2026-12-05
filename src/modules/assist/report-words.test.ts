import { describe, expect, it } from "vitest";

import { checkDefinition } from "@/modules/reports/service";

import { reportFromWords } from "./report-words";

describe("reportFromWords: ask in words", () => {
  it("builds a grouped money report as a bar chart", () => {
    const { definition: d } = reportFromWords("Total deal value by owner", null);
    expect(d).toMatchObject({
      source: "deals",
      groupBy: "owner",
      measure: { fn: "sum", field: "amount" },
      view: "bar",
    });
    expect(checkDefinition(d)).toEqual([]);
  });

  it("reads a choice filter and a money threshold", () => {
    const { definition: d } = reportFromWords("Gold deals over 1m", null);
    expect(d.filters).toEqual([
      { field: "grade", op: "is", value: "GOLD" },
      { field: "amount", op: "gte", value: "1000000" },
    ]);
    expect(checkDefinition(d)).toEqual([]);
  });

  it("groups by month as a line chart", () => {
    const { definition: d } = reportFromWords("How many qualified leads per month", null);
    expect(d).toMatchObject({
      source: "leads",
      groupBy: "createdAt",
      measure: { fn: "count", field: null },
      view: "line",
      filters: [{ field: "status", op: "is", value: "QUALIFIED" }],
    });
  });

  it("starts on deals as a plain table when nothing is named", () => {
    const { definition: d } = reportFromWords("show me everything", null);
    expect(d.source).toBe("deals");
    expect(d.view).toBe("table");
    expect(d.groupBy).toBeNull();
  });
});

describe("reportFromWords: chat and refine", () => {
  const base = reportFromWords("Total deal value by owner", null).definition;

  it("keeps what the text does not mention", () => {
    const { definition: d } = reportFromWords("only gold ones", base);
    expect(d).toMatchObject({ source: "deals", groupBy: "owner", measure: { fn: "sum" } });
    expect(d.filters).toEqual([{ field: "grade", op: "is", value: "GOLD" }]);
  });

  it("changes the chart and clears filters", () => {
    const gold = reportFromWords("only gold ones", base).definition;
    const { definition: d } = reportFromWords("clear the filters and make it a line chart", gold);
    expect(d.filters).toEqual([]);
    expect(d.view).toBe("line");
  });

  it("switches source when asked", () => {
    expect(reportFromWords("now leads by channel", base).definition).toMatchObject({
      source: "leads",
      groupBy: "channel",
    });
  });

  it("says when nothing changed", () => {
    expect(reportFromWords("hmm", base).unchanged).toBe(true);
  });
});
