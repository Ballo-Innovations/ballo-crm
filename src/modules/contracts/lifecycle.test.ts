import { describe, expect, it } from "vitest";

import {
  buildContractEmail,
  contractEmailHtml,
  contractEmailVariables,
  CONTRACT_EMAIL_KINDS,
  escapeHtml,
  fillTokens,
  parseEmailTemplates,
} from "./emails";
import {
  canDo,
  contractRisks,
  contractTotals,
  lifecycleStatus,
  linkExpiry,
  nextSigner,
  parseFilter,
  parseSort,
  reminderDue,
  renewalValues,
  signingState,
} from "./service";
import { acceptSummary, summaryFallback, type ContractSummaryFacts } from "./summary";

const d = (s: string) => new Date(`${s}T00:00:00Z`);
const DAY = 86_400_000;

describe("lifecycleStatus", () => {
  const c = { startDate: d("2027-01-01"), endDate: d("2027-12-31") };
  it("a signed contract goes live on its start date", () => {
    expect(lifecycleStatus({ ...c, status: "SIGNED" }, d("2026-12-31"))).toBeNull();
    expect(lifecycleStatus({ ...c, status: "SIGNED" }, d("2027-01-01"))).toBe("ACTIVE");
  });
  it("expires the day after its end date, whether signed or active", () => {
    expect(lifecycleStatus({ ...c, status: "ACTIVE" }, d("2027-12-31"))).toBeNull();
    expect(lifecycleStatus({ ...c, status: "ACTIVE" }, d("2028-01-01"))).toBe("EXPIRED");
    expect(lifecycleStatus({ ...c, status: "SIGNED" }, d("2028-01-01"))).toBe("EXPIRED");
  });
  it("leaves every other status alone", () => {
    for (const status of [
      "DRAFT",
      "SENT",
      "PARTIALLY_SIGNED",
      "EXPIRED",
      "TERMINATED",
      "VOIDED",
    ] as const) {
      expect(lifecycleStatus({ ...c, status }, d("2030-01-01"))).toBeNull();
    }
  });
});

describe("canDo", () => {
  it("is one table of what each status allows", () => {
    expect(canDo("DRAFT", "edit")).toBe(true);
    expect(canDo("SENT", "edit")).toBe(false);
    expect(canDo("SENT", "void")).toBe(true);
    expect(canDo("ACTIVE", "terminate")).toBe(true);
    expect(canDo("EXPIRED", "renew")).toBe(true);
    expect(canDo("TERMINATED", "renew")).toBe(false);
    expect(canDo("VOIDED", "duplicate")).toBe(true);
  });
});

describe("signing order and links", () => {
  const signers = [
    { order: 1, signedAt: null, expiresAt: null },
    { order: 2, signedAt: null, expiresAt: null },
  ];
  const now = d("2027-01-10");
  it("only the first unsigned signer can sign; the rest wait", () => {
    expect(signingState(signers[0]!, "SENT", signers, now)).toBe("ready");
    expect(signingState(signers[1]!, "SENT", signers, now)).toBe("waiting");
    const after = [{ ...signers[0]!, signedAt: now }, signers[1]!];
    expect(signingState(after[1]!, "PARTIALLY_SIGNED", after, now)).toBe("ready");
    expect(nextSigner(after)?.order).toBe(2);
    expect(nextSigner([{ order: 1, signedAt: now }])).toBeNull();
  });
  it("a link expires 30 days after its email", () => {
    const sentAt = d("2027-01-01");
    expect(linkExpiry(sentAt).toISOString().slice(0, 10)).toBe("2027-01-31");
    const s = { order: 1, signedAt: null, expiresAt: linkExpiry(sentAt) };
    expect(signingState(s, "SENT", [s], d("2027-02-01"))).toBe("expired");
  });
  it("a cancelled contract's links are closed", () => {
    expect(signingState(signers[0]!, "VOIDED", signers, now)).toBe("closed");
  });
});

describe("reminderDue", () => {
  const base = {
    signedAt: null,
    sentAt: d("2027-01-01"),
    remindedAt: null,
    reminderCount: 0,
    expiresAt: d("2027-01-31"),
  };
  it("every 3 days after the email or the last reminder", () => {
    expect(reminderDue(base, d("2027-01-03"))).toBe(false);
    expect(reminderDue(base, d("2027-01-04"))).toBe(true);
    expect(
      reminderDue({ ...base, remindedAt: d("2027-01-04"), reminderCount: 1 }, d("2027-01-06")),
    ).toBe(false);
  });
  it("never after 3 reminders, a signature, or the link's expiry, nor before the email", () => {
    expect(reminderDue({ ...base, reminderCount: 3 }, d("2027-01-20"))).toBe(false);
    expect(reminderDue({ ...base, signedAt: d("2027-01-02") }, d("2027-01-20"))).toBe(false);
    expect(reminderDue(base, d("2027-02-02"))).toBe(false);
    expect(reminderDue({ ...base, sentAt: null }, d("2027-01-20"))).toBe(false);
  });
});

describe("renewalValues", () => {
  it("starts the day after and runs the same length", () => {
    const v = renewalValues(
      { startDate: "2026-01-01", endDate: "2026-12-31", termMonths: "12", uptime: "99.9%" },
      { startDate: d("2026-01-01"), endDate: d("2026-12-31") },
    );
    expect(v).toMatchObject({
      startDate: "2027-01-01",
      endDate: "2027-12-31",
      termMonths: "12",
      uptime: "99.9%",
    });
  });
  it("keeps a two-year term two years", () => {
    const v = renewalValues({}, { startDate: d("2025-03-15"), endDate: d("2027-03-14") });
    expect(v).toMatchObject({ startDate: "2027-03-15", endDate: "2029-03-14" });
    expect(v.termMonths).toBeUndefined();
  });
});

describe("list helpers", () => {
  it("parses filters and sorts, falling back to safe defaults", () => {
    expect(parseFilter("out")).toBe("out");
    expect(parseFilter("nope")).toBe("all");
    expect(parseSort("value.asc")).toEqual({ key: "value", dir: "asc" });
    expect(parseSort("ends")).toEqual({ key: "ends", dir: "asc" });
    expect(parseSort("")).toEqual({ key: "updated", dir: "desc" });
  });
  it("totals live value, what renews in 90 days and what is out for signature", () => {
    const now = d("2027-01-01");
    const t = contractTotals(
      [
        { status: "ACTIVE", annualValue: 100, endDate: new Date(now.getTime() + 40 * DAY) },
        { status: "SIGNED", annualValue: 50, endDate: new Date(now.getTime() + 200 * DAY) },
        { status: "SENT", annualValue: 30, endDate: now },
        { status: "EXPIRED", annualValue: 999, endDate: now },
      ],
      now,
    );
    expect(t).toEqual({
      live: 150,
      liveCount: 2,
      renewing: 100,
      renewingCount: 1,
      out: 30,
      outCount: 1,
    });
  });
});

describe("contractRisks", () => {
  const c = { startDate: d("2027-01-01"), endDate: d("2027-12-31") };
  it("flags terms outside the standard, quoting the contract's own numbers", () => {
    const keys = contractRisks(
      { uptime: "99.99%", responseHours: "1", paymentTerms: "90 days", customerSignatory: "" },
      c,
    ).map((r) => r.key);
    expect(keys).toEqual(["uptime", "response", "payment", "signatory"]);
  });
  it("flags very long and very short terms; standard terms raise nothing", () => {
    expect(
      contractRisks({}, { startDate: d("2027-01-01"), endDate: d("2031-01-01") })[0]?.key,
    ).toBe("term");
    expect(
      contractRisks({}, { startDate: d("2027-01-01"), endDate: d("2027-03-01") })[0]?.key,
    ).toBe("term");
    expect(
      contractRisks({ uptime: "99.9%", responseHours: "4", paymentTerms: "30 days" }, c),
    ).toEqual([]);
  });
});

describe("contract emails (BalloAds)", () => {
  it("every kind is a full HTML email with its @tokens, filled for the preview", () => {
    for (const k of CONTRACT_EMAIL_KINDS) {
      const html = contractEmailHtml(k);
      expect(html).toMatch(/^<!DOCTYPE html>/);
      expect(html).toContain("@contractTitle");
      const filled = fillTokens(
        html,
        contractEmailVariables(k, { contractTitle: "MSA", orgName: "Org" }),
      );
      expect(filled).not.toContain("@contractTitle");
    }
  });
  it("escapes values, including @ so a value can't become a token", () => {
    expect(escapeHtml(`<b>"Tom & Co" @x</b>`)).toBe(
      "&lt;b&gt;&quot;Tom &amp; Co&quot; &#64;x&lt;/b&gt;",
    );
  });
  it("uses the organisation's BalloAds template when one is set, our design otherwise", () => {
    const own = buildContractEmail(
      "signRequest",
      "a@b.example",
      { contractTitle: "MSA" },
      { signRequest: "7" },
    );
    expect(own).toMatchObject({ templateId: "7", subject: "Please sign: MSA" });
    expect(own.html).toBeUndefined();
    const ours = buildContractEmail("signRequest", "a@b.example", { contractTitle: "MSA" }, {});
    expect(ours.saveAsTemplateName).toBe("BalloCRM - Contract signing request");
    expect(ours.html).toContain("@actionUrl");
  });
  it("keeps only known kinds with numeric ids from the setting", () => {
    expect(
      parseEmailTemplates({ signRequest: " 12 ", reminder: "abc", nope: "3", voided: 5 }),
    ).toEqual({
      signRequest: "12",
      voided: "5",
    });
    expect(parseEmailTemplates(null)).toEqual({});
  });
});

describe("contract summary (Brutus)", () => {
  const facts: ContractSummaryFacts = {
    title: "Kafue - MSA",
    accountName: "Kafue Logistics",
    templateName: "Master Services Agreement",
    annualValue: 48_000_000,
    startDate: d("2027-01-01"),
    endDate: d("2027-12-31"),
    values: { uptime: "99.99%", paymentTerms: "30 days" },
    risks: [
      {
        key: "uptime",
        level: "high",
        text: "Uptime of 99.99% is above what the network normally commits (99.9%).",
      },
    ],
  };
  it("accepts a reply that only uses the contract's numbers", () => {
    const r = acceptSummary(
      "Kafue Logistics pays 480,000 a year for services from 2027 to 2027 at 99.99% uptime. Check the 99.99% uptime before sending.",
      facts,
    );
    expect(r.ok).toBe(true);
  });
  it("rejects a reply with a number that is not in the contract", () => {
    expect(acceptSummary("Kafue Logistics gets a 15% discount.", facts)).toEqual({
      ok: false,
      reason: "number not in the facts",
    });
  });
  it("falls back to the template, naming the first flag", () => {
    expect(summaryFallback(facts)).toContain("Check before sending: Uptime of 99.99%");
    expect(summaryFallback({ ...facts, risks: [] })).toContain("No terms stand out");
  });
});
