import { describe, expect, it } from "vitest";

import { resolveVocabulary } from "@/modules/industry/service";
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

// E21-08: a question the reports cannot answer gets a clear reply, not a guessed report.
describe("questions a report cannot answer (E21-08)", () => {
  it("says so when nothing in the question is in the records", () => {
    const r = reportFromWords("what's the weather like tomorrow", null);
    expect(r.cannot).toMatch(/^I can't answer that from your records/);
  });

  it("points a question about the future at the forecast", () => {
    const r = reportFromWords("how many deals will we win next year", null);
    expect(r.cannot).toMatch(/Forecast/);
  });

  it("answers a question it can read", () => {
    expect(reportFromWords("how many leads per month", null).cannot).toBeUndefined();
    expect(reportFromWords("total deal value by owner", null).cannot).toBeUndefined();
  });

  it("never refuses a refinement of a report on screen", () => {
    const base = reportFromWords("deals by owner", null).definition;
    expect(reportFromWords("as a line chart", base).cannot).toBeUndefined();
  });
});

// Page review: an organisation asks in its own words (a school's enquiries and admissions, a
// church's touchpoints), the reply uses them, and the standard words still work.
describe("asking in the organisation's words", () => {
  const school = resolveVocabulary("school");
  const church = resolveVocabulary("church");

  it("reads a source by the organisation's noun and answers in its words", () => {
    const r = reportFromWords("How many qualified enquiries per month", null, school);
    expect(r.definition).toMatchObject({ source: "leads", groupBy: "createdAt", view: "line" });
    expect(r.definition.filters).toEqual([{ field: "status", op: "is", value: "QUALIFIED" }]);
    expect(r.understood[0]).toBe("about enquiries");
    expect(
      reportFromWords("Total admission value by owner", null, school).definition,
    ).toMatchObject({ source: "deals", groupBy: "owner", measure: { fn: "sum", field: "amount" } });
    expect(
      reportFromWords("Enrolment agreements by status", null, school).definition,
    ).toMatchObject({ source: "contracts", groupBy: "status" });
    expect(reportFromWords("Touchpoints by type", null, church).definition).toMatchObject({
      source: "activities",
      groupBy: "type",
    });
  });

  it("groups by a field the organisation names in its words", () => {
    const r = reportFromWords("Admissions by family", null, school);
    expect(r.definition.groupBy).toBe("account");
    expect(r.understood).toContain("grouped by family");
  });

  it("switches source when a refinement names another in its words", () => {
    const base = reportFromWords("admissions by owner", null, school).definition;
    expect(reportFromWords("show enquiries instead", base, school).definition.source).toBe("leads");
  });

  it("still reads the standard words", () => {
    expect(reportFromWords("won deals by account", null, school).definition.source).toBe("deals");
    expect(reportFromWords("how many leads per month", null, school).definition.source).toBe(
      "leads",
    );
  });

  it("says what it can answer in the organisation's words", () => {
    const r = reportFromWords("what's the weather like tomorrow", null, school);
    expect(r.cannot).toMatch(/^I can't answer that from your records/);
    expect(r.cannot).toMatch(/enquiries, admissions, families or activities/);
  });

  it("names Brutus's reading in the organisation's words too", () => {
    const rules = reportFromWords("what money is coming in next quarter", null, school);
    const r = applyReportAi(rules, { source: "leads", groupBy: "company" }, null, school);
    expect(r.definition).toMatchObject({ source: "leads", groupBy: "company" });
    expect(r.understood).toEqual(expect.arrayContaining(["about enquiries", "grouped by family"]));
  });
});
