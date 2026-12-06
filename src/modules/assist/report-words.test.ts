import { describe, expect, it } from "vitest";

import { checkDefinition } from "@/modules/reports/service";

import { applyReportAi, reportFromWords, reportVocabulary } from "./report-words";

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

describe("applyReportAi: Brutus over the rules", () => {
  it("fills what the rules missed and keeps the result valid", () => {
    const rules = reportFromWords("what's our pipeline worth split across reps", null);
    const { definition: d } = applyReportAi(
      rules,
      { groupBy: "owner", measure: "sum", measureField: "amount", choices: ["grade=GOLD"] },
      null,
    );
    expect(d).toMatchObject({
      source: "deals",
      groupBy: "owner",
      measure: { fn: "sum", field: "amount" },
      view: "bar",
    });
    expect(d.filters).toEqual([{ field: "grade", op: "is", value: "GOLD" }]);
    expect(checkDefinition(d)).toEqual([]);
  });

  it("ignores fields and choices that do not belong to the source", () => {
    const rules = reportFromWords("leads", null);
    const { definition: d } = applyReportAi(
      rules,
      { groupBy: "stage", choices: ["grade=GOLD"] },
      null,
    );
    expect(d.groupBy).toBeNull();
    expect(d.filters).toEqual([]);
  });

  it("switches to the source Brutus read when the rules found none", () => {
    const rules = reportFromWords("what money is coming in next quarter", null);
    expect(applyReportAi(rules, { source: "contracts" }, null).definition.source).toBe("contracts");
  });

  it("offers Brutus the whole vocabulary", () => {
    const v = reportVocabulary();
    expect(v.groupBy).toContain("owner");
    expect(v.measureField).toContain("amount");
    expect(v.choices).toContain("grade=GOLD");
  });
});
