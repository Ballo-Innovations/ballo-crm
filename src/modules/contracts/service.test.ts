import { describe, expect, it } from "vitest";

import {
  RENEWAL_ALERT_RULES,
  blocksToMarkdown,
  bucketTotals,
  daysUntil,
  decodeSignaturePng,
  displayValues,
  extractMergeFields,
  fieldDef,
  fieldUseCounts,
  fillTemplate,
  filterRenewals,
  holdsRenewal,
  isoDate,
  markdownBlocks,
  nextReminder,
  onRenewalsPage,
  parseIsoDate,
  parseAmount,
  prefillValues,
  renderContract,
  renewalAlert,
  renewalBucket,
  renewalMark,
  renewalProgress,
  renewalStage,
  renewalsDue,
  shortTitle,
  signedCount,
  signerToRemind,
  sortCases,
  sortRenewals,
  splitFields,
  stageTotals,
  statusAfterSigning,
  stepIndex,
  storageKeys,
  templateSummary,
  termMonths,
  termProgress,
  termText,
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

describe("the renewals page: stage, time left and who belongs on it (page review)", () => {
  it("follows the renewal contract's status: a voided one is not started, a signed one stays signed", () => {
    expect(renewalStage(null)).toBe("none");
    expect(renewalStage(undefined)).toBe("none");
    expect(renewalStage("VOIDED")).toBe("none");
    expect(renewalStage("DRAFT")).toBe("draft");
    expect(renewalStage("SENT")).toBe("out");
    expect(renewalStage("PARTIALLY_SIGNED")).toBe("out");
    for (const s of ["SIGNED", "ACTIVE", "EXPIRED", "TERMINATED"] as const) {
      expect(renewalStage(s)).toBe("signed");
    }
  });

  it("puts a contract under Lapsed once it has ended, else under its 30, 60 or 90 day mark", () => {
    expect([-400, -1, 0, 30, 31, 60, 61, 90].map(renewalBucket)).toEqual([
      "late",
      "late",
      "30",
      "30",
      "60",
      "60",
      "90",
      "90",
    ]);
    expect(renewalBucket(91)).toBeNull();
  });

  it("keeps a lapsed contract until it is renewed, and drops one renewed in time once it ends", () => {
    const on = (status: "SIGNED" | "ACTIVE" | "EXPIRED" | "TERMINATED" | "DRAFT", days: number, stage: "none" | "draft" | "out" | "signed") =>
      onRenewalsPage({ status, days, stage });
    expect(on("ACTIVE", 20, "none")).toBe(true);
    expect(on("SIGNED", 90, "signed")).toBe(true);
    expect(on("ACTIVE", 91, "none")).toBe(false);
    expect(on("EXPIRED", -3, "none")).toBe(true);
    expect(on("EXPIRED", -400, "draft")).toBe(true);
    expect(on("EXPIRED", -1, "out")).toBe(true);
    expect(on("EXPIRED", -1, "signed")).toBe(false);
    expect(on("TERMINATED", 10, "none")).toBe(false);
    expect(on("DRAFT", 10, "none")).toBe(false);
  });

  it("groups stages into not started, in progress and renewed for the list's filter", () => {
    expect(renewalProgress("none")).toBe("start");
    expect(renewalProgress("draft")).toBe("progress");
    expect(renewalProgress("out")).toBe("progress");
    expect(renewalProgress("signed")).toBe("done");
  });

  it("shows the most severe case first, then the oldest; high and critical hold a renewal", () => {
    const cases = [
      { id: "low", severity: "LOW" as const, openedAt: "2026-12-01T00:00:00Z" },
      { id: "high-new", severity: "HIGH" as const, openedAt: "2026-12-10T00:00:00Z" },
      { id: "crit", severity: "CRITICAL" as const, openedAt: "2026-12-12T00:00:00Z" },
      { id: "high-old", severity: "HIGH" as const, openedAt: "2026-12-02T00:00:00Z" },
    ];
    expect(sortCases(cases).map((c) => c.id)).toEqual(["crit", "high-old", "high-new", "low"]);
    expect(["CRITICAL", "HIGH", "MEDIUM", "LOW"].map((s) => holdsRenewal(s as "LOW"))).toEqual([
      true,
      true,
      false,
      false,
    ]);
  });

  it("drops the account name from the front of a title, never leaving it empty", () => {
    expect(shortTitle("Kafue Mills - Managed WAN, 6 sites", "Kafue Mills")).toBe(
      "Managed WAN, 6 sites",
    );
    expect(shortTitle("Master services agreement", "Kafue Mills")).toBe(
      "Master services agreement",
    );
    expect(shortTitle("Kafue Mills - ", "Kafue Mills")).toBe("Kafue Mills - ");
  });

  it("sorts by end date, so lapsed ones lead, then by account name", () => {
    const items = [
      { id: "b", endDate: "2027-01-10T00:00:00Z", accountName: "Zed" },
      { id: "lapsed", endDate: "2026-12-01T00:00:00Z", accountName: "Kafue" },
      { id: "a", endDate: "2027-01-10T00:00:00Z", accountName: "Acme" },
    ];
    expect(sortRenewals(items).map((r) => r.id)).toEqual(["lapsed", "a", "b"]);
  });
});

describe("the renewals page: filters, totals and the modal's message (page review)", () => {
  const item = (
    id: string,
    over: Partial<{
      title: string;
      accountName: string;
      days: number;
      bucket: "late" | "30" | "60" | "90";
      stage: "none" | "draft" | "out" | "signed";
      owner: { id: string };
      annualValue: number;
    }> = {},
  ) => ({
    id,
    title: `${id} - Managed WAN`,
    accountName: id,
    days: 20,
    bucket: "30" as const,
    stage: "none" as const,
    owner: { id: "u1" },
    annualValue: 100,
    ...over,
  });
  const items = [
    item("Kafue Mills", { days: -4, bucket: "late", annualValue: 500 }),
    item("Chongwe Farms", { days: 12, stage: "draft", owner: { id: "u2" }, annualValue: 200 }),
    item("Kitwe Motors", { days: 45, bucket: "60", stage: "out", annualValue: 300 }),
    item("Mansa Health", { days: 80, bucket: "90", stage: "signed", annualValue: 400 }),
    item("Ndola Grain", { days: 70, bucket: "90", owner: { id: "u2" }, annualValue: 50 }),
  ];
  const ids = (rows: { id: string }[]) => rows.map((r) => r.id);

  it("searches every word in the account name and the title", () => {
    expect(ids(filterRenewals(items, { q: "kafue" }))).toEqual(["Kafue Mills"]);
    expect(ids(filterRenewals(items, { q: "managed  chongwe" }))).toEqual(["Chongwe Farms"]);
    expect(filterRenewals(items, { q: "lusaka" })).toEqual([]);
    expect(filterRenewals(items, {})).toHaveLength(5);
  });

  it("filters by owner, tile, progress and the board's Ends within", () => {
    expect(ids(filterRenewals(items, { ownerId: "u2" }))).toEqual(["Chongwe Farms", "Ndola Grain"]);
    expect(ids(filterRenewals(items, { bucket: "90" }))).toEqual(["Mansa Health", "Ndola Grain"]);
    expect(ids(filterRenewals(items, { progress: "progress" }))).toEqual([
      "Chongwe Farms",
      "Kitwe Motors",
    ]);
    expect(ids(filterRenewals(items, { progress: "done" }))).toEqual(["Mansa Health"]);
    expect(ids(filterRenewals(items, { within: 30 }))).toEqual(["Kafue Mills", "Chongwe Farms"]);
    expect(ids(filterRenewals(items, { bucket: null, progress: null, within: null }))).toHaveLength(5);
  });

  it("totals each tile: how many, the value at stake and how many are not started", () => {
    const t = bucketTotals(items);
    expect(t.late).toEqual({ count: 1, value: 500, notStarted: 1 });
    expect(t["30"]).toEqual({ count: 1, value: 200, notStarted: 0 });
    expect(t["60"]).toEqual({ count: 1, value: 300, notStarted: 0 });
    expect(t["90"]).toEqual({ count: 2, value: 450, notStarted: 1 });
    expect(bucketTotals([]).late).toEqual({ count: 0, value: 0, notStarted: 0 });
  });

  it("totals each board column with its lapsed ones and those due within 30 days", () => {
    const t = stageTotals(items);
    expect(t.none).toEqual({ count: 2, value: 550, lapsed: 1, within30: 0 });
    expect(t.draft).toEqual({ count: 1, value: 200, lapsed: 0, within30: 1 });
    expect(t.out).toEqual({ count: 1, value: 300, lapsed: 0, within30: 0 });
    expect(t.signed).toEqual({ count: 1, value: 400, lapsed: 0, within30: 0 });
  });

  it("leads the modal with the most pressing message", () => {
    const high = [{ severity: "HIGH" as const }];
    const low = [{ severity: "LOW" as const }];
    type Cases = Parameters<typeof renewalAlert>[0]["cases"];
    const alert = (
      days: number,
      stage: "none" | "draft" | "out" | "signed",
      cases: Cases = low,
    ) => renewalAlert({ days, stage, cases });
    expect(alert(-2, "none", high)).toBe("lapsed");
    expect(alert(-2, "out")).toBe("lapsed");
    expect(alert(10, "none", high)).toBe("case");
    expect(alert(10, "signed", high)).toBeNull();
    expect(alert(10, "none")).toBe("start");
    expect(alert(30, "draft")).toBe("send");
    expect(alert(31, "draft")).toBeNull();
    expect(alert(45, "none")).toBe("reminder");
    expect(alert(45, "out")).toBeNull();
    expect(RENEWAL_ALERT_RULES.map((r) => r.kind)).toEqual([
      "lapsed",
      "case",
      "start",
      "send",
      "reminder",
    ]);
  });

  it("says when the next reminder email goes: 60 days out, then 30, then none", () => {
    const end = new Date("2027-03-01T00:00:00Z");
    expect(nextReminder(75, end)).toEqual({ mark: 60, on: new Date("2026-12-31T00:00:00Z") });
    expect(nextReminder(61, end)?.mark).toBe(60);
    expect(nextReminder(60, end)).toEqual({ mark: 30, on: new Date("2027-01-30T00:00:00Z") });
    expect(nextReminder(30, end)).toBeNull();
    expect(nextReminder(-3, end)).toBeNull();
  });

  it("reminds the signer whose turn it is, when their link can go again", () => {
    const s = (order: number, state: string, signedAt: string | null = null) => ({
      id: `s${order}`,
      order,
      state,
      signedAt,
    });
    expect(signerToRemind([s(2, "waiting"), s(1, "used", "2026-12-01")])).toBeNull();
    expect(signerToRemind([s(2, "ready"), s(1, "used", "2026-12-01")])?.id).toBe("s2");
    expect(signerToRemind([s(1, "expired"), s(2, "waiting")])?.id).toBe("s1");
    expect(signerToRemind([s(1, "closed")])).toBeNull();
    expect(signerToRemind([s(1, "used", "2026-12-01")])).toBeNull();
    expect(signedCount([s(1, "used", "2026-12-01"), s(2, "ready")])).toBe(1);
  });

  it("gives a contract's length in months and words", () => {
    const len = (start: string, end: string) =>
      termMonths({ startDate: new Date(start), endDate: new Date(end) });
    expect(len("2026-01-01T00:00:00Z", "2026-12-31T00:00:00Z")).toBe(12);
    expect(len("2025-01-01T00:00:00Z", "2026-12-31T00:00:00Z")).toBe(24);
    expect(len("2026-01-01T00:00:00Z", "2026-01-05T00:00:00Z")).toBe(1);
    expect([1, 6, 12, 18, 24, 36].map(termText)).toEqual([
      "1 month",
      "6 months",
      "1 year",
      "18 months",
      "2 years",
      "3 years",
    ]);
  });
});
