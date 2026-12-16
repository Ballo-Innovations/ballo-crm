import { describe, expect, it } from "vitest";

import type { CustomValues } from "@/modules/customfields/types";

import {
  filterableFields,
  hasLinks,
  listColumns,
  shownListColumns,
  parseFields,
  parseRecordFilter,
  recordListQuery,
  parseLinks,
  planFields,
  recordValues,
  recordsNavItem,
  typeKeyFromName,
} from "./service";
import { recordInputSchema, recordTypeInputSchema, type RecordField } from "./types";

// E22-01: an organisation defines its own record types. Pure rules, no database.
const field = (over: Partial<RecordField>): RecordField => ({
  key: "f",
  label: "Field",
  type: "TEXT",
  options: [],
  required: false,
  ...over,
});

const status = field({
  key: "status",
  label: "Status",
  type: "SELECT",
  options: ["Active", "Lapsed"],
});
const premium = field({ key: "premium", label: "Premium", type: "NUMBER", required: true });
const renews = field({ key: "renews", label: "Renews on", type: "DATE" });

describe("typeKeyFromName", () => {
  it("makes the type's address from its plural name", () => {
    expect(typeKeyFromName("Policies")).toBe("policies");
    expect(typeKeyFromName("Farm plots")).toBe("farm-plots");
    expect(typeKeyFromName("Écoles & crèches")).toBe("ecoles-creches");
  });

  it("numbers a key that is taken and falls back when nothing is left", () => {
    expect(typeKeyFromName("Policies", new Set(["policies"]))).toBe("policies-2");
    expect(typeKeyFromName("Policies", new Set(["policies", "policies-2"]))).toBe("policies-3");
    expect(typeKeyFromName("&&&")).toBe("records");
  });
});

describe("recordTypeInputSchema", () => {
  const base = { nameOne: "Policy", nameMany: "Policies" };

  it("accepts a type with links and fields, choices typed one per line", () => {
    const out = recordTypeInputSchema.parse({
      ...base,
      links: ["deal", "account"],
      fields: [
        { label: "Status", type: "SELECT", options: "Active\nLapsed\n" },
        { label: "Premium", type: "NUMBER", required: "on" },
      ],
    });
    // Links come back in the fixed order, whatever order they were sent in.
    expect(out.links).toEqual(["account", "deal"]);
    expect(out.fields[0]?.options).toEqual(["Active", "Lapsed"]);
    expect(out.fields[1]?.required).toBe(true);
  });

  it("needs both names", () => {
    const res = recordTypeInputSchema.safeParse({ nameOne: " ", nameMany: "" });
    expect(res.success).toBe(false);
  });

  it("refuses a field called Name, a repeated field name and a choice list under two", () => {
    const res = recordTypeInputSchema.safeParse({
      ...base,
      fields: [
        { label: "Name", type: "TEXT" },
        { label: "Region", type: "TEXT" },
        { label: "region", type: "TEXT" },
        { label: "Status", type: "SELECT", options: ["Only"] },
        { label: "Cover", type: "SELECT", options: ["Life", "life"] },
      ],
    });
    expect(res.success).toBe(false);
    const paths = res.success ? [] : res.error.issues.map((i) => i.path.join("."));
    expect(paths).toEqual([
      "fields.0.label",
      "fields.2.label",
      "fields.3.options",
      "fields.4.options",
    ]);
  });

  it("refuses a link that is not one of the built-in records", () => {
    expect(recordTypeInputSchema.safeParse({ ...base, links: ["lead"] }).success).toBe(false);
  });
});

describe("planFields", () => {
  it("gives a new field a key from its name, clear of the keys in use", () => {
    const out = planFields(
      [status],
      [
        {
          key: "status",
          label: "Status",
          type: "SELECT",
          options: ["Active", "Lapsed"],
          required: false,
        },
        { label: "Status", type: "TEXT", options: [], required: false },
        { label: "Sum insured (ZMW)", type: "NUMBER", options: [], required: true },
      ],
    );
    expect(out.ok && out.fields.map((f) => f.key)).toEqual([
      "status",
      "status_2",
      "sum_insured_zmw",
    ]);
    expect(out.ok && out.removed).toEqual([]);
  });

  it("keeps a field's key and type when it is renamed, and takes the new order", () => {
    const out = planFields(
      [status, premium],
      [
        { key: "premium", label: "Annual premium", type: "NUMBER", options: [], required: false },
        {
          key: "status",
          label: "State",
          type: "SELECT",
          options: ["Active", "Lapsed", "Cancelled"],
          required: true,
        },
      ],
    );
    expect(out.ok && out.fields).toEqual([
      { key: "premium", label: "Annual premium", type: "NUMBER", options: [], required: false },
      {
        key: "status",
        label: "State",
        type: "SELECT",
        options: ["Active", "Lapsed", "Cancelled"],
        required: true,
      },
    ]);
  });

  it("refuses to change the type of a field that exists", () => {
    const out = planFields(
      [premium],
      [{ key: "premium", label: "Premium", type: "TEXT", options: [], required: false }],
    );
    expect(out).toEqual({
      ok: false,
      index: 0,
      message: "Premium is a number field and stays one. Add a new field instead.",
    });
  });

  it("reports the fields left out, whose values go with them", () => {
    const out = planFields(
      [status, premium, renews],
      [
        {
          key: "status",
          label: "Status",
          type: "SELECT",
          options: ["Active", "Lapsed"],
          required: false,
        },
      ],
    );
    expect(out.ok && out.removed).toEqual(["premium", "renews"]);
  });

  it("treats a key the type does not have as a new field, and drops choices from other types", () => {
    const out = planFields(
      [],
      [{ key: "ghost", label: "Region", type: "TEXT", options: ["a", "b"], required: false }],
    );
    expect(out.ok && out.fields).toEqual([
      { key: "region", label: "Region", type: "TEXT", options: [], required: false },
    ]);
  });

  it("uses a key only once when it is sent twice", () => {
    const out = planFields(
      [status],
      [
        {
          key: "status",
          label: "Status",
          type: "SELECT",
          options: ["Active", "Lapsed"],
          required: false,
        },
        { key: "status", label: "Second", type: "SELECT", options: ["A", "B"], required: false },
      ],
    );
    expect(out.ok && out.fields.map((f) => f.key)).toEqual(["status", "second"]);
  });
});

describe("parseFields and parseLinks", () => {
  it("reads stored fields and drops anything that is not one", () => {
    expect(
      parseFields([
        status,
        { key: "x", label: "No type" },
        "nonsense",
        { key: "n", label: "Count", type: "NUMBER", required: true },
        { key: "bad key", label: "Bad", type: "TEXT" },
        { key: "odd", label: "Odd", type: "COLOUR" },
      ]),
    ).toEqual([status, { key: "n", label: "Count", type: "NUMBER", options: [], required: true }]);
    expect(parseFields(null)).toEqual([]);
    expect(parseFields({})).toEqual([]);
  });

  it("keeps known links only, in the fixed order", () => {
    expect(parseLinks(["deal", "lead", "account", "deal"])).toEqual(["account", "deal"]);
    expect(parseLinks(null)).toEqual([]);
  });
});

describe("recordValues", () => {
  const fields = [status, premium, renews];

  it("checks each value against its field and stores them by key", () => {
    const out = recordValues(fields, {
      "cf.status": "lapsed",
      "cf.premium": "12,500",
      "cf.renews": "2027-03-01",
      "cf.unknown": "ignored",
    });
    expect(out).toEqual({
      ok: true,
      values: { status: "Lapsed", premium: 12500, renews: "2027-03-01" },
    });
  });

  it("reads a values object too, as the API sends it", () => {
    const out = recordValues(fields, { values: { premium: 900 } });
    expect(out).toEqual({ ok: true, values: { premium: 900 } });
  });

  it("names the field in each error, under the form's input name", () => {
    const out = recordValues(fields, { "cf.status": "Unknown", "cf.premium": "" });
    expect(out).toEqual({
      ok: false,
      fields: {
        "cf.status": "Pick one of the Status choices.",
        "cf.premium": "Enter Premium.",
      },
    });
  });

  it("keeps values the save does not name and clears a blank one", () => {
    const out = recordValues(
      fields,
      { "cf.premium": "700", "cf.renews": "" },
      { status: "Active", premium: 500, renews: "2026-01-01", gone: "x" },
    );
    expect(out).toEqual({ ok: true, values: { status: "Active", premium: 700 } });
  });

  it("asks for a required field even when the save names no values at all", () => {
    expect(recordValues(fields, {})).toEqual({
      ok: false,
      fields: { "cf.premium": "Enter Premium." },
    });
    // Unless the record already has it.
    expect(recordValues(fields, {}, { premium: 1 })).toEqual({ ok: true, values: { premium: 1 } });
  });
});

describe("recordInputSchema", () => {
  it("trims the name and turns blank links into none", () => {
    expect(
      recordInputSchema.parse({ name: "  MTR-0042 ", accountId: "", contactId: " c1 " }),
    ).toEqual({ name: "MTR-0042", accountId: null, contactId: "c1" });
  });

  it("needs a name", () => {
    expect(recordInputSchema.safeParse({ name: " " }).success).toBe(false);
  });
});

describe("listColumns", () => {
  it("shows the first three fields as list columns", () => {
    const many = [status, premium, renews, field({ key: "notes", label: "Notes" })];
    expect(listColumns(many).map((f) => f.key)).toEqual(["status", "premium", "renews"]);
  });
});

describe("list columns with something to show (page review)", () => {
  const address = field({ key: "address", label: "Address" });
  const town = field({ key: "town", label: "Town" });
  const stage = field({ key: "stage", label: "Status", type: "SELECT", options: ["Live"] });
  const live = field({ key: "live", label: "Go-live date", type: "DATE" });
  const fields = [address, town, stage, live];
  const keys = (list: RecordField[]) => list.map((f) => f.key);

  it("leaves out a field no row has filled in, and takes the next one instead", () => {
    const rows: { values: CustomValues }[] = [
      { values: { town: "Lusaka", stage: "Live" } },
      { values: { address: "", town: "Ndola" } },
    ];
    expect(keys(shownListColumns(fields, rows))).toEqual(["town", "stage"]);
    expect(keys(shownListColumns(fields, [...rows, { values: { live: "2026-12-01" } }]))).toEqual([
      "town",
      "stage",
      "live",
    ]);
    expect(
      keys(shownListColumns(fields, [{ values: { address: "Plot 12", town: "Kitwe" } }], 1)),
    ).toEqual(["address"]);
    expect(shownListColumns([address], [{ values: {} }])).toEqual([]);
  });

  it("shows the first three when there are no rows to look at", () => {
    expect(keys(shownListColumns(fields, []))).toEqual(["address", "town", "stage"]);
  });

  it("knows when no row is linked to anything", () => {
    const none = { account: null, contact: null, opportunity: null };
    expect(hasLinks([none, none])).toBe(false);
    expect(hasLinks([none, { ...none, contact: { id: "c1", name: "Ruth Phiri" } }])).toBe(true);
    expect(hasLinks([])).toBe(false);
  });
});

describe("list filters", () => {
  const insured = field({ key: "insured", label: "Insured", type: "BOOLEAN" });
  const fields = [status, premium, insured];

  it("offers the fields with a fixed set of answers", () => {
    expect(filterableFields(fields).map((f) => f.key)).toEqual(["status", "insured"]);
  });

  it("reads known fields and values from the URL and ignores the rest", () => {
    expect(
      parseRecordFilter(
        {
          "cf.status": "Lapsed,Nope,Lapsed,__blank",
          "cf.insured": ["yes"],
          "cf.premium": "__set",
          "cf.ghost": "x",
        },
        fields,
      ),
    ).toEqual({ status: ["Lapsed", "__blank"], insured: ["yes"] });
    expect(parseRecordFilter({}, fields)).toEqual({});
  });

  it("writes the list's state back to the URL", () => {
    expect(recordListQuery({ q: " mtr ", page: 2, filter: { status: ["Active", "Lapsed"] } })).toBe(
      "q=mtr&cf.status=Active%2CLapsed&page=2",
    );
    expect(recordListQuery({ q: "", page: 1, filter: {} })).toBe("");
  });
});

describe("recordsNavItem", () => {
  const policies = { key: "policies", nameOne: "Policy", nameMany: "Policies" };
  const claims = { key: "claims", nameOne: "Claim", nameMany: "Claims" };

  it("is absent when the organisation has no record types", () => {
    expect(recordsNavItem([])).toBeNull();
  });

  it("names the menu item after a single type", () => {
    expect(recordsNavItem([policies])).toMatchObject({
      title: "Policies",
      href: "/records",
      tabs: [{ title: "Policies", href: "/records/policies" }],
    });
  });

  it("holds several types as tabs under Records", () => {
    const item = recordsNavItem([policies, claims]);
    expect(item?.title).toBe("Records");
    expect(item?.tabs?.map((t) => t.href)).toEqual(["/records/policies", "/records/claims"]);
  });
});
