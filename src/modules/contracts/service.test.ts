import { describe, expect, it } from "vitest";

import {
  blocksToMarkdown,
  daysUntil,
  decodeSignaturePng,
  displayValues,
  extractMergeFields,
  fieldDef,
  fieldUseCounts,
  fillTemplate,
  isoDate,
  markdownBlocks,
  parseIsoDate,
  parseAmount,
  prefillValues,
  renderContract,
  renewalMark,
  renewalsDue,
  splitFields,
  statusAfterSigning,
  stepIndex,
  storageKeys,
  templateSummary,
  termProgress,
  tokenState,
  unresolvedFields,
  validateMergeValues,
  wordingDiffers,
} from "./service";

const BODY =
  "# Agreement\n\nBetween Infratel and {{accountName}} for {{ services }}. {{accountName}} pays {{annualValue}}.";

describe("extractMergeFields (E7-01)", () => {
  it("lists each field once, in order of first use, spaces inside braces allowed", () => {
    expect(extractMergeFields(BODY)).toEqual(["accountName", "services", "annualValue"]);
  });
  it("is empty for a body without fields and ignores malformed braces", () => {
    expect(extractMergeFields("No fields {here} or {{ 1bad }}")).toEqual([]);
  });
});

describe("fillTemplate (E7-01)", () => {
  it("replaces every occurrence of every field", () => {
    const r = fillTemplate(BODY, {
      accountName: "Kafue Mills",
      services: "Colocation",
      annualValue: "K 1",
    });
    expect(r.missing).toEqual([]);
    expect(r.text).toBe(
      "# Agreement\n\nBetween Infratel and Kafue Mills for Colocation. Kafue Mills pays K 1.",
    );
    expect(unresolvedFields(r.text)).toEqual([]);
  });
  it("leaves a missing or blank field in place and reports it", () => {
    const r = fillTemplate(BODY, { accountName: "Kafue Mills", services: "  " });
    expect(r.missing).toEqual(["services", "annualValue"]);
    expect(r.text).toContain("{{ services }}");
    expect(r.text).toContain("{{annualValue}}");
    expect(unresolvedFields(r.text)).toEqual(["{{ services }}", "{{annualValue}}"]);
  });
});

describe("unresolvedFields", () => {
  it("catches anything brace-shaped, valid name or not", () => {
    expect(unresolvedFields("a {{ x }} b {{1}} c {{}}")).toEqual(["{{ x }}", "{{1}}", "{{}}"]);
  });
});

describe("fieldDef", () => {
  it("knows the seeded fields and labels unknown ones from their name", () => {
    expect(fieldDef("annualValue").kind).toBe("money");
    expect(fieldDef("siteAddress")).toEqual({ label: "Site Address", kind: "text" });
  });
});

describe("parseAmount / parseIsoDate", () => {
  it("parses kwacha into ngwee", () => {
    expect(parseAmount("250,000")).toBe(25_000_000);
    expect(parseAmount("K 1 200.50")).toBe(120_050);
    expect(parseAmount("ZMW12")).toBe(1200);
  });
  it("rejects zero, negatives and text", () => {
    for (const bad of ["0", "-5", "abc", "1.234", ""]) expect(parseAmount(bad)).toBeNull();
  });
  it("parses real calendar dates only", () => {
    expect(parseIsoDate("2027-01-31")?.toISOString()).toBe("2027-01-31T00:00:00.000Z");
    expect(parseIsoDate("2027-02-30")).toBeNull();
    expect(parseIsoDate("31/01/2027")).toBeNull();
  });
});

describe("validateMergeValues (E7-02)", () => {
  const fields = ["accountName", "annualValue", "startDate", "endDate"];
  const ok = {
    accountName: "Kafue Mills",
    annualValue: "250,000",
    startDate: "2027-01-01",
    endDate: "2027-12-31",
  };
  it("passes a complete form", () => {
    expect(validateMergeValues(fields, ok)).toEqual({});
  });
  it("requires every field and checks money and dates", () => {
    const e = validateMergeValues(fields, {
      accountName: " ",
      annualValue: "lots",
      startDate: "x",
    });
    expect(Object.keys(e).sort()).toEqual(["accountName", "annualValue", "endDate", "startDate"]);
    expect(e.annualValue).toMatch(/Enter an amount/);
  });
  it("needs the end after the start", () => {
    expect(validateMergeValues(fields, { ...ok, endDate: "2026-12-31" }).endDate).toMatch(/after/);
  });
});

describe("displayValues / renderContract", () => {
  it("formats money and dates for reading", () => {
    const d = displayValues({ annualValue: "250000", startDate: "2027-01-01", accountName: "X" });
    expect(d.annualValue).toMatch(/250,000/);
    expect(d.startDate).toMatch(/2027/);
    expect(d.accountName).toBe("X");
  });
  it("renders the template with no unresolved fields when all are given (TC-60)", () => {
    const r = renderContract(BODY, { accountName: "A", services: "B", annualValue: "10" });
    expect(r.missing).toEqual([]);
    expect(unresolvedFields(r.text)).toEqual([]);
  });
});

describe("prefillValues (E7-02, E7-07)", () => {
  it("fills from the account, today and a year's term", () => {
    const v = prefillValues({
      account: { name: "Kafue Mills", city: "Lusaka", sectorLabel: "Mining" },
      contact: { name: "Ruth Phiri", title: "CFO" },
      today: new Date("2026-12-02T10:00:00Z"),
    });
    expect(v).toMatchObject({
      accountName: "Kafue Mills",
      accountCity: "Lusaka",
      startDate: "2026-12-02",
      endDate: "2027-12-01",
      customerSignatory: "Ruth Phiri",
    });
    expect(v.annualValue).toBeUndefined();
  });
  it("adds the deal's products and annual value", () => {
    const v = prefillValues({
      account: { name: "A", city: null, sectorLabel: "Mining" },
      products: ["Colocation", "SD-WAN"],
      annualValue: 25_000_050,
      today: new Date("2026-01-01T00:00:00Z"),
    });
    expect(v.services).toBe("Colocation, SD-WAN");
    expect(v.annualValue).toBe("250000.5");
    expect(parseAmount(v.annualValue!)).toBe(25_000_050);
  });
});

describe("markdownBlocks (E7-03)", () => {
  it("turns headings, bullets, rules and paragraphs into blocks", () => {
    expect(markdownBlocks("# T\n## S\nline one\nline **two**\n\n- a\n* b\n---\nend")).toEqual([
      { kind: "h1", text: "T" },
      { kind: "h2", text: "S" },
      { kind: "p", text: "line one line two" },
      { kind: "li", text: "a" },
      { kind: "li", text: "b" },
      { kind: "hr" },
      { kind: "p", text: "end" },
    ]);
  });
});

describe("storageKeys", () => {
  it("keeps each contract's files under its own prefix", () => {
    expect(storageKeys.pdf("c1")).toBe("contracts/c1/contract.pdf");
    expect(storageKeys.signed("c1")).toBe("contracts/c1/signed.pdf");
    expect(storageKeys.signature("c1", "s1")).toBe("contracts/c1/signatures/s1.png");
  });
});

describe("signing (E7-04, E7-05)", () => {
  it("steps through draft, sent, partially signed, signed", () => {
    expect(
      ["DRAFT", "SENT", "PARTIALLY_SIGNED", "SIGNED"].map((s) => stepIndex(s as never)),
    ).toEqual([0, 1, 2, 3]);
    expect(stepIndex("ACTIVE")).toBe(4);
  });
  it("is SIGNED only when every signer has signed", () => {
    const t = new Date();
    expect(statusAfterSigning([{ signedAt: t }, { signedAt: null }])).toBe("PARTIALLY_SIGNED");
    expect(statusAfterSigning([{ signedAt: t }, { signedAt: t }])).toBe("SIGNED");
  });
  it("uses a token once, and only while the contract is out for signature (TC-63)", () => {
    expect(tokenState({ signedAt: null }, "SENT")).toBe("ready");
    expect(tokenState({ signedAt: null }, "PARTIALLY_SIGNED")).toBe("ready");
    expect(tokenState({ signedAt: new Date() }, "PARTIALLY_SIGNED")).toBe("used");
    expect(tokenState({ signedAt: null }, "DRAFT")).toBe("closed");
    expect(tokenState({ signedAt: null }, "TERMINATED")).toBe("closed");
  });
  it("accepts a PNG data URL and rejects anything else", () => {
    const png = new Uint8Array(120);
    png.set([0x89, 0x50, 0x4e, 0x47]);
    const b64 = btoa(String.fromCharCode(...png));
    expect(decodeSignaturePng(`data:image/png;base64,${b64}`)?.length).toBe(120);
    expect(decodeSignaturePng(`data:image/jpeg;base64,${b64}`)).toBeNull();
    expect(decodeSignaturePng("data:image/png;base64,AAAA")).toBeNull();
    const notPng = btoa("x".repeat(120));
    expect(decodeSignaturePng(`data:image/png;base64,${notPng}`)).toBeNull();
  });
});

describe("renewals (E7-06)", () => {
  const now = new Date("2026-12-02T08:00:00Z");
  const inDays = (n: number) => new Date(now.getTime() + n * 86_400_000);
  it("counts whole days up", () => {
    expect(daysUntil(inDays(0.2), now)).toBe(1);
    expect(daysUntil(inDays(30), now)).toBe(30);
  });
  it("puts each contract at its 90, 60 or 30 day mark", () => {
    expect([0, 30, 31, 60, 61, 90].map(renewalMark)).toEqual([30, 30, 60, 60, 90, 90]);
    expect(renewalMark(91)).toBeNull();
    expect(renewalMark(-1)).toBeNull();
  });
  it("lists signed and active contracts ending within 90 days, soonest first", () => {
    const rows = renewalsDue(
      [
        { id: "a", status: "ACTIVE" as const, endDate: inDays(70) },
        { id: "b", status: "SIGNED" as const, endDate: inDays(10) },
        { id: "c", status: "DRAFT" as const, endDate: inDays(5) },
        { id: "d", status: "ACTIVE" as const, endDate: inDays(120) },
        { id: "e", status: "ACTIVE" as const, endDate: inDays(-3) },
        { id: "f", status: "ACTIVE" as const, endDate: inDays(45) },
      ],
      now,
    );
    expect(rows.map((r) => [r.id, r.mark])).toEqual([
      ["b", 30],
      ["f", 60],
      ["a", 90],
    ]);
  });
  it("isoDate prints the UTC day", () => {
    expect(isoDate(new Date("2027-03-04T23:00:00Z"))).toBe("2027-03-04");
  });
});

describe("the contract as a sheet (contract page, new contract, template studio)", () => {
  it("splits a line into plain runs and fields, in order", () => {
    expect(splitFields("Between us and {{accountName}}, for {{ services }}.")).toEqual([
      { text: "Between us and " },
      { field: "accountName" },
      { text: ", for " },
      { field: "services" },
      { text: "." },
    ]);
    expect(splitFields("{{annualValue}}")).toEqual([{ field: "annualValue" }]);
    expect(splitFields("No fields")).toEqual([{ text: "No fields" }]);
  });

  it("writes blocks back as markdown that reads as the same blocks", () => {
    const md =
      "# Agreement\n\nBetween us and {{accountName}}.\n\n## Fees\n\n- {{annualValue}} a year\n- Paid {{paymentTerms}}\n\n---\n\nSigned by {{customerSignatory}}.";
    const blocks = markdownBlocks(md);
    expect(blocksToMarkdown(blocks)).toBe(md);
    expect(markdownBlocks(blocksToMarkdown(blocks))).toEqual(blocks);
  });

  it("drops empty blocks and squeezes line breaks when writing markdown", () => {
    expect(
      blocksToMarkdown([
        { kind: "h2", text: " Term " },
        { kind: "p", text: "" },
        { kind: "p", text: "From {{startDate}}\nto {{endDate}}." },
      ]),
    ).toBe("## Term\n\nFrom {{startDate}} to {{endDate}}.");
  });

  it("counts how often each field is used", () => {
    expect(fieldUseCounts(BODY)).toEqual({ accountName: 2, services: 1, annualValue: 1 });
  });

  it("describes a template by its clauses, or its first paragraph with fields as labels, kept short", () => {
    expect(templateSummary(BODY)).toBe(
      "Between Infratel and customer name for services. customer name pays annual value.",
    );
    expect(templateSummary("# Only a heading")).toBe("");
    expect(
      templateSummary(
        "# T\n\nBetween us.\n\n## 1. Services\n\nx\n\n## 2. Term\n\ny\n\n## Signatures\n\nz",
      ),
    ).toBe("Covers services, term.");
    const long = templateSummary(`# T\n\n${"word ".repeat(60)}`);
    expect(long.length).toBeLessThanOrEqual(110);
    expect(long.endsWith("…")).toBe(true);
  });

  it("knows when a contract's wording has left its template, ignoring spacing", () => {
    expect(wordingDiffers(BODY, `${BODY}\n\n`)).toBe(false);
    expect(wordingDiffers(BODY, BODY.replace("pays", "owes"))).toBe(true);
  });

  it("says how far through its term a contract is", () => {
    const c = { startDate: new Date("2027-01-01"), endDate: new Date("2027-12-31") };
    expect(termProgress(c, new Date("2026-12-01"))).toBe(0);
    expect(termProgress(c, new Date("2027-07-02T12:00:00Z"))).toBe(50);
    expect(termProgress(c, new Date("2028-02-01"))).toBe(100);
  });
});
