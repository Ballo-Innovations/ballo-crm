import { describe, expect, it } from "vitest";

import {
  asValues,
  buildValuesSchema,
  csvValue,
  customFilterToQuery,
  filterParam,
  inputValue,
  sortDefs,
  customParams,
  customParamsToQuery,
  filterOptions,
  formatValue,
  keyFromLabel,
  mergeValues,
  parseColumns,
  parseCustomFilter,
  parseValue,
  readCustomInput,
  valueMatches,
  withoutCustom,
} from "./service";
import { BLANK, HAS_VALUE, defInputSchema, type FieldDef } from "./types";

// E18-03: the value schema is built from the field definitions, one rule per type.
const def = (over: Partial<FieldDef>): FieldDef => ({
  id: over.key ?? "f",
  entity: "LEAD",
  key: "f",
  label: "Field",
  type: "TEXT",
  options: [],
  required: false,
  order: 0,
  active: true,
  ...over,
});

const region = def({
  key: "region",
  label: "Region",
  type: "SELECT",
  options: ["Copperbelt", "Lusaka"],
});
const sites = def({ key: "sites", label: "Sites", type: "NUMBER" });
const renewal = def({ key: "renewal", label: "Renewal", type: "DATE" });
const partner = def({ key: "partner", label: "Partner", type: "BOOLEAN" });
const ref = def({ key: "ref", label: "Reference", type: "TEXT" });

describe("keys", () => {
  it("come from the label, unique within the record type", () => {
    expect(keyFromLabel("Region (Zambia)")).toBe("region_zambia");
    expect(keyFromLabel("2nd contact")).toBe("f_2nd_contact");
    expect(keyFromLabel("!!!")).toBe("field");
    expect(keyFromLabel("Region", new Set(["region", "region_2"]))).toBe("region_3");
  });
});

describe("one value per type", () => {
  it("text is trimmed and capped", () => {
    expect(parseValue(ref, "  PO-114 ")).toEqual({ ok: true, value: "PO-114" });
    expect(parseValue(ref, "x".repeat(501)).ok).toBe(false);
  });

  it("numbers accept commas and spaces, and refuse words", () => {
    expect(parseValue(sites, "1,250")).toEqual({ ok: true, value: 1250 });
    expect(parseValue(sites, 3.5)).toEqual({ ok: true, value: 3.5 });
    expect(parseValue(sites, "many")).toEqual({ ok: false, message: "Enter a number for Sites." });
  });

  it("dates are real calendar days as YYYY-MM-DD", () => {
    expect(parseValue(renewal, "2031-02-28")).toEqual({ ok: true, value: "2031-02-28" });
    expect(parseValue(renewal, "2031-02-30").ok).toBe(false);
    expect(parseValue(renewal, "28/02/2031").ok).toBe(false);
  });

  it("a single choice must be one of the choices, in any case", () => {
    expect(parseValue(region, "lusaka")).toEqual({ ok: true, value: "Lusaka" });
    expect(parseValue(region, "Eastern")).toEqual({
      ok: false,
      message: "Pick one of the Region choices.",
    });
  });

  it("yes or no takes the usual words and booleans", () => {
    expect(parseValue(partner, "yes")).toEqual({ ok: true, value: true });
    expect(parseValue(partner, "No")).toEqual({ ok: true, value: false });
    expect(parseValue(partner, false)).toEqual({ ok: true, value: false });
    expect(parseValue(partner, "maybe").ok).toBe(false);
  });

  it("blank is null for every type: the value is cleared", () => {
    for (const d of [ref, sites, renewal, region, partner]) {
      expect(parseValue(d, "")).toEqual({ ok: true, value: null });
      expect(parseValue(d, null)).toEqual({ ok: true, value: null });
    }
  });
});

describe("the schema built from the definitions", () => {
  const defs = [
    region,
    sites,
    def({ key: "old", label: "Old", active: false }),
    { ...ref, required: true },
  ];

  it("keeps the values given for active fields, errors under cf.<key>", () => {
    const ok = buildValuesSchema(defs, { enforceRequired: true }).safeParse({
      region: "copperbelt",
      sites: "4",
      ref: "A1",
      old: "ignored",
      stray: "ignored",
    });
    expect(ok.success && ok.data).toEqual({ region: "Copperbelt", sites: 4, ref: "A1" });

    const bad = buildValuesSchema(defs, { enforceRequired: true }).safeParse({ sites: "x" });
    expect(bad.success).toBe(false);
    expect(bad.error?.issues.map((i) => [i.path.join("."), i.message])).toEqual([
      ["cf.sites", "Enter a number for Sites."],
      ["cf.ref", "Enter Reference."],
    ]);
  });

  it("checks a required field only when asked to", () => {
    expect(buildValuesSchema(defs, { enforceRequired: false }).safeParse({}).success).toBe(true);
  });
});

describe("saving values", () => {
  it("reads the API's customFields and the form's cf.<key> entries", () => {
    expect(readCustomInput({ company: "x" })).toEqual({ provided: false, values: {} });
    expect(readCustomInput({ customFields: { a: 1 }, "cf.b": "two" })).toEqual({
      provided: true,
      values: { a: 1, b: "two" },
    });
  });

  it("merges into what the record holds; null clears; other keys stay", () => {
    expect(mergeValues({ a: 1, b: "x", kept: true }, { a: 2, b: null })).toEqual({
      a: 2,
      kept: true,
    });
    expect(mergeValues(null, { a: "y" })).toEqual({ a: "y" });
  });

  it("drops customFields from a parsed body before it reaches the database", () => {
    expect(withoutCustom({ company: "x", customFields: { a: 1 } })).toEqual({ company: "x" });
  });
});

describe("display", () => {
  it("formats each type for people", () => {
    expect(formatValue(sites, 12500)).toBe("12,500");
    expect(formatValue(partner, true)).toBe("Yes");
    expect(formatValue(renewal, "2031-02-28")).toBe("28 Feb 2031");
    expect(formatValue(ref, undefined)).toBeNull();
  });
});

describe("list filters and columns", () => {
  it("offers choices for a single choice and yes/no, and has-a-value for the rest", () => {
    expect(filterOptions(region).map((o) => o.value)).toEqual(["Copperbelt", "Lusaka", BLANK]);
    expect(filterOptions(partner).map((o) => o.value)).toEqual(["yes", "no", BLANK]);
    expect(filterOptions(sites).map((o) => o.value)).toEqual([HAS_VALUE, BLANK]);
  });

  it("a record passes when its value is any of those picked", () => {
    expect(valueMatches(region, "Lusaka", ["Lusaka", "Copperbelt"])).toBe(true);
    expect(valueMatches(region, undefined, [BLANK])).toBe(true);
    expect(valueMatches(region, "Lusaka", [BLANK])).toBe(false);
    expect(valueMatches(partner, false, ["no"])).toBe(true);
    expect(valueMatches(sites, 0, [HAS_VALUE])).toBe(true);
    expect(valueMatches(sites, undefined, [])).toBe(true);
  });

  it("reads filters and columns from the URL and writes them back", () => {
    const raw = { "cf.region": "Lusaka,Nowhere", "cf.gone": "x", cols: "sites,region,gone" };
    const defs = [region, sites];
    expect(parseCustomFilter(raw, defs)).toEqual({ region: ["Lusaka"] });
    expect(parseColumns(raw.cols, defs)).toEqual(["region", "sites"]);
    const p = customParams(raw);
    expect(p).toEqual({
      cf: { region: ["Lusaka", "Nowhere"], gone: ["x"] },
      cols: ["sites", "region", "gone"],
    });
    expect(customParamsToQuery(p)).toEqual(raw);
    expect(customParams({ q: "x" })).toEqual({});
  });
});

describe("a field definition", () => {
  it("a single choice needs two different choices, one per line", () => {
    const ok = defInputSchema.safeParse({
      entity: "ACCOUNT",
      label: "Region",
      type: "SELECT",
      options: "Lusaka\nCopperbelt\n",
    });
    expect(ok.success && ok.data.options).toEqual(["Lusaka", "Copperbelt"]);
    const one = defInputSchema.safeParse({
      entity: "ACCOUNT",
      label: "R",
      type: "SELECT",
      options: "A",
    });
    expect(one.error?.issues[0]?.message).toBe("Give at least two choices.");
    const dup = defInputSchema.safeParse({
      entity: "ACCOUNT",
      label: "R",
      type: "SELECT",
      options: ["A", "a"],
    });
    expect(dup.error?.issues[0]?.message).toBe("Each choice only once.");
    expect(defInputSchema.safeParse({ entity: "ACCOUNT", label: " ", type: "TEXT" }).success).toBe(
      false,
    );
  });
});

describe("small helpers", () => {
  it("reads stored JSON safely and writes values back as typed", () => {
    expect(asValues({ a: "x", b: 2, c: true, d: { no: 1 }, e: null })).toEqual({
      a: "x",
      b: 2,
      c: true,
    });
    expect(asValues(null)).toEqual({});
    expect(asValues([1])).toEqual({});
    expect(inputValue(partner, true)).toBe("yes");
    expect(inputValue(partner, false)).toBe("no");
    expect(inputValue(sites, undefined)).toBe("");
    expect(csvValue(sites, 12)).toBe("12");
  });

  it("names filter params, writes filters back and orders fields", () => {
    expect(filterParam("region")).toBe("cf.region");
    expect(customFilterToQuery({ region: ["Lusaka", "Copperbelt"], empty: [] })).toEqual({
      "cf.region": "Lusaka,Copperbelt",
    });
    const sorted = sortDefs([
      { order: 2, label: "B" },
      { order: 1, label: "Z" },
      { order: 1, label: "A" },
    ]);
    expect(sorted.map((d) => d.label)).toEqual(["A", "Z", "B"]);
  });
});
