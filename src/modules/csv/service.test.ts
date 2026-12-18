import { describe, expect, it } from "vitest";

import { AppError } from "@/lib/errors";
import type { FieldDef } from "@/modules/customfields/types";

import {
  accountsCsv,
  plainAmount,
  LEAD_IMPORT_HEADERS,
  leadTemplateCsv,
  leadsCsv,
  MAX_IMPORT_ROWS,
  opportunitiesCsv,
  parseCsv,
  renewalsCsv,
  toCsv,
  validateLeadRows,
} from "./service";

describe("parseCsv", () => {
  it("splits plain rows and cells", () => {
    expect(parseCsv("a,b,c\n1,2,3")).toEqual([
      ["a", "b", "c"],
      ["1", "2", "3"],
    ]);
  });

  it("keeps commas, doubled quotes and newlines inside quoted cells", () => {
    expect(parseCsv('name,note\n"Kafue, Ltd","He said ""hi""\nthen left"')).toEqual([
      ["name", "note"],
      ["Kafue, Ltd", 'He said "hi"\nthen left'],
    ]);
  });

  it("handles CRLF, a byte order mark, a trailing newline and blank lines", () => {
    expect(parseCsv("﻿a,b\r\n1,2\r\n\r\n3,4\r\n")).toEqual([
      ["a", "b"],
      ["1", "2"],
      ["3", "4"],
    ]);
  });

  it("keeps empty cells, including a trailing one", () => {
    expect(parseCsv("a,,c,\n")).toEqual([["a", "", "c", ""]]);
  });

  it("returns no rows for empty text", () => {
    expect(parseCsv("")).toEqual([]);
    expect(parseCsv("\n\n")).toEqual([]);
  });

  it("rejects an unclosed quote", () => {
    expect(() => parseCsv('a,"b\n1,2')).toThrow(AppError);
  });
});

describe("toCsv", () => {
  it("joins rows with CRLF and quotes only what needs it", () => {
    expect(
      toCsv(
        ["Name", "Note"],
        [
          ["Kafue, Ltd", 'say "hi"'],
          ["Plain", "line\nbreak"],
        ],
      ),
    ).toBe('Name,Note\r\n"Kafue, Ltd","say ""hi"""\r\nPlain,"line\nbreak"\r\n');
  });

  it("writes null as empty, numbers and booleans as text", () => {
    expect(toCsv(["a", "b", "c"], [[null, 12, true]])).toBe("a,b,c\r\n,12,true\r\n");
  });

  it("guards text that a spreadsheet would run as a formula", () => {
    expect(toCsv(["a"], [["=SUM(A1)"], ["+260"], ["@x"], ["-5 days"]])).toBe(
      "a\r\n'=SUM(A1)\r\n'+260\r\n'@x\r\n'-5 days\r\n",
    );
    // numbers stay numbers
    expect(toCsv(["a"], [[-5]])).toBe("a\r\n-5\r\n");
  });

  it("round-trips through parseCsv", () => {
    const rows = [["Kafue, Ltd", 'a "b"', "x\ny", ""]];
    expect(parseCsv(toCsv(["1", "2", "3", "4"], rows)).slice(1)).toEqual(rows);
  });
});

describe("plainAmount", () => {
  it("turns integer ngwee into kwacha with two decimals", () => {
    expect(plainAmount(640000000)).toBe("6400000.00");
    expect(plainAmount(12345)).toBe("123.45");
    expect(plainAmount(5)).toBe("0.05");
    expect(plainAmount(0)).toBe("0.00");
    expect(plainAmount(-150)).toBe("-1.50");
  });

  it("uses the organisation's currency and its own decimals (E12-16)", () => {
    expect(plainAmount(12345, "USD")).toBe("123.45");
    expect(plainAmount(1500, "JPY")).toBe("1500");
    expect(plainAmount(1234, "KWD")).toBe("1.234");
  });
});

const when = new Date("2026-03-04T05:06:07.000Z");

describe("exports", () => {
  it("leadsCsv writes codes, ISO dates and the owner", () => {
    const csv = leadsCsv([
      {
        id: "l1",
        company: "Kafue Valley Foods",
        contactName: "Ruth Phiri",
        email: "ruth@kv.example",
        phone: "+260977123456",
        sector: "RETAIL",
        source: null,
        channel: "MANUAL",
        status: "NEW",
        notes: null,
        ownerId: "u1",
        owner: "Mutale Banda",
        createdAt: when,
        convertedOpportunityId: null,
      },
    ]);
    const [header, row] = parseCsv(csv);
    expect(header).toEqual([...LEAD_IMPORT_HEADERS, "Channel", "Owner", "Created"]);
    expect(row).toEqual([
      "Kafue Valley Foods",
      "Ruth Phiri",
      "ruth@kv.example",
      "'+260977123456",
      "RETAIL",
      "",
      "NEW",
      "",
      "MANUAL",
      "Mutale Banda",
      "2026-03-04T05:06:07.000Z",
    ]);
  });

  it("accountsCsv writes ARR and pipeline in kwacha", () => {
    const [header, row] = parseCsv(
      accountsCsv([
        {
          id: "a1",
          name: "Copperbelt Mining",
          city: null,
          sector: "MINING",
          sectorName: "Mining",
          tier: "TIER1",
          lifecycle: "ACTIVE",
          owner: "Mutale Banda",
          engagementScore: 70,
          arr: 123456,
          pipeline: 100,
        },
      ]),
    );
    expect(header).toEqual([
      "Name",
      "City",
      "Sector",
      "Tier",
      "Lifecycle",
      "Owner",
      "Engagement",
      "ARR (ZMW)",
      "Open pipeline (ZMW)",
    ]);
    expect(row).toEqual([
      "Copperbelt Mining",
      "",
      "MINING",
      "TIER1",
      "ACTIVE",
      "Mutale Banda",
      "70",
      "1234.56",
      "1.00",
    ]);
  });

  it("opportunitiesCsv writes amounts in kwacha, the owner's name and the close date", () => {
    const [header, row, second] = parseCsv(
      opportunitiesCsv(
        [
          {
            id: "o1",
            name: "SD-WAN",
            account: "Copperbelt Mining",
            stage: "NEGOTIATE",
            amount: 100000,
            weightedValue: 50000,
            grade: "GOLD",
            score: 58,
            ownerId: "u1",
            closeDate: when,
          },
          {
            id: "o2",
            name: "Fibre",
            account: "Acme",
            stage: "QUALIFY",
            amount: 1,
            weightedValue: 0,
            grade: "BRONZE",
            score: 1,
            ownerId: "gone",
          },
        ],
        new Map([["u1", "Mutale Banda"]]),
      ),
    );
    expect(header).toEqual([
      "Name",
      "Account",
      "Stage",
      "Amount (ZMW)",
      "Weighted (ZMW)",
      "Score",
      "Grade",
      "Owner",
      "Close date",
    ]);
    expect(row).toEqual([
      "SD-WAN",
      "Copperbelt Mining",
      "NEGOTIATE",
      "1000.00",
      "500.00",
      "58",
      "GOLD",
      "Mutale Banda",
      "2026-03-04T05:06:07.000Z",
    ]);
    expect(second?.slice(-2)).toEqual(["", ""]);
  });
});

describe("leadTemplateCsv", () => {
  it("has the import headers and one example row that validates", () => {
    const table = parseCsv(leadTemplateCsv());
    expect(table[0]).toEqual([...LEAD_IMPORT_HEADERS]);
    const result = validateLeadRows(table);
    expect(result.error).toBeUndefined();
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]?.errors).toEqual([]);
  });
});

describe("validateLeadRows", () => {
  const header = ["Company", "Contact name", "Email", "Phone", "Sector", "Source", "Status"];

  it("validates each row with the lead form's rules and numbers rows by file line", () => {
    const { rows, error } = validateLeadRows([
      header,
      ["Kafue Foods", "Ruth Phiri", "ruth@kf.example", "097 712 3456", "RETAIL", "Expo", "NEW"],
      ["", "No Company", "not-an-email", "", "", "", ""],
      ["Lusaka Bank", "Ben Tembo", "", "", "Banking", "", "contacted"],
    ]);
    expect(error).toBeUndefined();
    expect(rows.map((r) => r.line)).toEqual([2, 3, 4]);
    expect(rows[0]).toMatchObject({
      errors: [],
      data: { company: "Kafue Foods", phone: "+260977123456", sector: "RETAIL", status: "NEW" },
    });
    expect(rows[1]?.data).toBeNull();
    expect(rows[1]?.errors).toEqual([
      "Company: Enter the company name.",
      "Email: Enter a valid email, like name@company.zm.",
    ]);
    // labels are accepted as well as codes, in any case; a blank status is New
    expect(rows[2]?.data).toMatchObject({ sector: "BANKING", status: "CONTACTED" });
  });

  it("matches sectors against the organisation's own list, by key or its name (E12-15)", () => {
    const sectors = [
      { key: "AGRICULTURE", name: "Agriculture", archived: false },
      { key: "BANKING", name: "Financial services", archived: false },
      { key: "MINING", name: "Mining", archived: true },
    ];
    const { rows } = validateLeadRows(
      [
        ["Company", "Contact name", "Sector"],
        ["A", "Ruth", "agriculture"],
        ["B", "Ben", "Financial services"],
        ["C", "Joe", "RETAIL"], // a standard key this organisation does not have
        ["D", "Ann", "Mining"], // archived
      ],
      sectors,
    );
    expect(rows.map((r) => r.data?.sector ?? null)).toEqual(["AGRICULTURE", "BANKING", null, null]);
    expect(rows[2]?.errors).toEqual(["Sector: Pick a sector from the list."]);
    expect(rows[3]?.errors).toEqual(["Sector: Pick a sector from the list."]);
  });

  it("the template's example uses one of the organisation's sectors", () => {
    const sectors = [{ key: "AGRICULTURE", name: "Agriculture", archived: false }];
    const table = parseCsv(leadTemplateCsv(sectors));
    expect(table[1]?.[4]).toBe("Agriculture");
    expect(validateLeadRows(table, sectors).rows[0]?.errors).toEqual([]);
  });

  it("matches headers in any case and order, ignores unknown columns", () => {
    const { rows } = validateLeadRows([
      ["extra", "CONTACT NAME", "company"],
      ["x", "Ruth", "Kafue"],
    ]);
    expect(rows[0]?.data).toMatchObject({ company: "Kafue", contactName: "Ruth", status: "NEW" });
  });

  it("will not import a converted status or set an owner", () => {
    const { rows } = validateLeadRows([
      ["Company", "Contact name", "Status", "Owner"],
      ["Kafue", "Ruth", "CONVERTED", "someone"],
    ]);
    expect(rows[0]?.data).toBeNull();
    expect(rows[0]?.errors[0]).toMatch(/^Status: /);
  });

  it("reports a file without the required columns", () => {
    expect(validateLeadRows([["Email"], ["a@b.zm"]]).error).toBe(
      "The file needs these columns: Company, Contact name.",
    );
  });

  it("reports an empty file or a header with no rows", () => {
    expect(validateLeadRows([]).error).toBe("The file is empty.");
    expect(validateLeadRows([header]).error).toBe("The file has a header but no rows.");
  });

  it("caps the number of rows", () => {
    const rows = Array.from({ length: MAX_IMPORT_ROWS + 1 }, () => ["A", "B"]);
    expect(validateLeadRows([["Company", "Contact name"], ...rows]).error).toBe(
      `Import up to ${MAX_IMPORT_ROWS.toLocaleString("en")} rows at a time; this file has ${(MAX_IMPORT_ROWS + 1).toLocaleString("en")}.`,
    );
  });

  it("reads back a file it exported, formula guard included", () => {
    const csv = leadsCsv([
      {
        id: "l1",
        company: "=Kafue",
        contactName: "Ruth Phiri",
        email: null,
        phone: "+260977123456",
        sector: null,
        source: null,
        channel: "MANUAL",
        status: "QUALIFIED",
        notes: "Line one\nline two",
        ownerId: null,
        owner: null,
        createdAt: when,
        convertedOpportunityId: null,
      },
    ]);
    const { rows } = validateLeadRows(parseCsv(csv));
    expect(rows[0]?.data).toMatchObject({
      company: "=Kafue",
      phone: "+260977123456",
      status: "QUALIFIED",
      notes: "Line one\nline two",
    });
  });

  it("treats short rows as blank cells", () => {
    const { rows } = validateLeadRows([["Company", "Contact name", "Email"], ["Kafue"]]);
    expect(rows[0]?.errors).toEqual(["Contact name: Enter a contact name."]);
    expect(rows[0]?.values).toEqual({ company: "Kafue", contactName: "", email: "" });
  });
});

// E18-03: custom fields are extra columns in every export, the template and the import.
describe("custom field columns", () => {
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
    options: ["Lusaka", "Copperbelt"],
  });
  const partner = def({ key: "partner", label: "Partner", type: "BOOLEAN" });
  const sites = def({ key: "sites", label: "Sites", type: "NUMBER", required: true });

  it("exports a column per field, as typed in", () => {
    const [header, row] = parseCsv(
      leadsCsv(
        [
          {
            id: "l1",
            company: "Kafue Valley Foods",
            contactName: "Ruth Phiri",
            email: null,
            phone: null,
            sector: null,
            source: null,
            channel: "MANUAL",
            status: "NEW",
            notes: null,
            ownerId: null,
            owner: null,
            createdAt: when,
            convertedOpportunityId: null,
            customFields: { region: "Lusaka", partner: true },
          },
        ],
        [region, partner],
      ),
    );
    expect(header?.slice(-2)).toEqual(["Region", "Partner"]);
    expect(row?.slice(-2)).toEqual(["Lusaka", "yes"]);
  });

  it("accounts and deals carry the fields too", () => {
    const [aHeader, aRow] = parseCsv(
      accountsCsv(
        [
          {
            id: "a1",
            name: "Copperbelt Mining",
            city: null,
            sector: "MINING",
            sectorName: "Mining",
            tier: "TIER1",
            lifecycle: "ACTIVE",
            owner: "Mutale Banda",
            engagementScore: 70,
            arr: 0,
            pipeline: 0,
            customFields: { region: "Copperbelt" },
          },
        ],
        [region],
      ),
    );
    expect(aHeader?.at(-1)).toBe("Region");
    expect(aRow?.at(-1)).toBe("Copperbelt");
    const [oHeader, oRow] = parseCsv(
      opportunitiesCsv(
        [
          {
            id: "o1",
            name: "SD-WAN",
            account: "Copperbelt Mining",
            stage: "NEGOTIATE",
            amount: 100000,
            weightedValue: 50000,
            grade: "GOLD",
            score: 58,
            ownerId: "u1",
            closeDate: when,
            customFields: { sites: 3 },
          },
        ],
        new Map([["u1", "Mutale Banda"]]),
        [sites],
      ),
    );
    expect(oHeader?.at(-1)).toBe("Sites");
    expect(oRow?.at(-1)).toBe("3");
  });

  it("the template lists the fields; an import reads, checks and requires them", () => {
    const [header] = parseCsv(leadTemplateCsv(undefined, [region, sites]));
    expect(header?.slice(-2)).toEqual(["Region", "Sites"]);
    const { rows } = validateLeadRows(
      [
        ["Company", "Contact name", "Region", "Sites"],
        ["Kafue", "Ruth", "lusaka", "4"],
        ["Mwela", "Ann", "Eastern", "2"],
        ["Chongwe", "Ben", "", ""],
      ],
      undefined,
      [region, sites],
    );
    expect(rows[0]?.data?.customFields).toEqual({ region: "Lusaka", sites: 4 });
    expect(rows[1]?.errors).toEqual(["Region: Pick one of the Region choices."]);
    expect(rows[2]?.errors).toEqual(["Sites: Enter Sites."]);
  });
});

describe("renewalsCsv (renewals page review)", () => {
  it("writes one row per contract: the end date, days left (below 0 once lapsed), the stage and the value", () => {
    const base = {
      cases: [],
      owner: { id: "u1", name: "Mutale Banda" },
    };
    const [header, lapsed, due] = parseCsv(
      renewalsCsv([
        {
          ...base,
          accountName: "Kafue Millers",
          title: "Kafue Millers - Managed WAN",
          endDate: "2026-12-06T00:00:00.000Z",
          days: -10,
          stage: "none",
          annualValue: 48_000_000,
        },
        {
          ...base,
          accountName: "Ndola Grain",
          title: "Ndola Grain - Fibre, 4 depots",
          endDate: "2027-01-05T00:00:00.000Z",
          days: 20,
          stage: "out",
          cases: [{ id: "k1", subject: "Slow line", severity: "HIGH", status: "OPEN", openedAt: "2026-12-01T00:00:00.000Z" }],
          annualValue: 12_500_050,
        },
      ]),
    );
    expect(header).toEqual([
      "Account",
      "Contract",
      "Ends",
      "Days left",
      "Renewal",
      "Open cases",
      "Owner",
      "Annual value (ZMW)",
    ]);
    expect(lapsed).toEqual([
      "Kafue Millers",
      "Kafue Millers - Managed WAN",
      "2026-12-06",
      "-10",
      "Not started",
      "0",
      "Mutale Banda",
      "480000.00",
    ]);
    expect(due).toEqual([
      "Ndola Grain",
      "Ndola Grain - Fibre, 4 depots",
      "2027-01-05",
      "20",
      "Out for signature",
      "1",
      "Mutale Banda",
      "125000.50",
    ]);
  });
});
