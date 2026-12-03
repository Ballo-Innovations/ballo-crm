import { describe, expect, it } from "vitest";

import {
  companyProfileByRules,
  sameValue,
  scoreFields,
  scoreLabels,
  tenderByRules,
  triageByRules,
  valuesOf,
} from "./service";

// E13-06: the rules fallback the AI readers use when Brutus cannot be (plan, allowance, key,
// error or refused reply), and the precision/recall scoring of the labelled sets.

describe("triageByRules", () => {
  it.each([
    ["We need a quotation for fibre in Ndola.", "SALES", "we need"],
    ["Our internet is not working since Monday.", "SUPPORT", "not working"],
    ["We are suppliers of toner. Price list attached.", "SUPPLIER", "we are suppliers"],
    ["Please find my CV for any vacancy.", "JOB_SEEKER", "cv"],
    ["You have won a prize, click here.", "SPAM", "you have won"],
    ["Tulefwaya internet, ni shinga?", "SALES", "tulefwaya"],
    ["Internet tailebomba.", "SUPPORT", "tailebomba"],
    ["Ndefwaya incito.", "JOB_SEEKER", "ndefwaya incito"],
    ["Tikufuna intaneti, mtengo ndi zingati?", "SALES", "tikufuna"],
    ["Intaneti sikugwira ntchito.", "SUPPORT", "sikugwira"],
    ["Ndikufuna ntchito.", "JOB_SEEKER", "ndikufuna ntchito"],
    ["Mwawina K5,000!", "SPAM", "mwawina"],
  ] as const)("%s -> %s", (text, label, quote) => {
    expect(triageByRules(text)).toEqual({ label, quote });
  });

  it("matches whole words only", () => {
    // "cv" inside a word and "price" inside "priceless" do not count.
    expect(triageByRules("abcvz priceless").quote).toBeNull();
  });

  it("a tie goes to the label checked first (spam before sales)", () => {
    expect(triageByRules("How much? You have won!").label).toBe("SPAM");
  });

  it("a message with none of the words is kept as a sales enquiry, with no quote", () => {
    expect(triageByRules("Hello there.")).toEqual({ label: "SALES", quote: null });
  });
});

describe("companyProfileByRules", () => {
  it("reads sector, town, phone and email with the line each came from", () => {
    const out = companyProfileByRules(
      "Kafue Bank of Commerce\nOffice: Cairo Road, Lusaka.\nCall +260 211 555 010 or info@kbc.example",
    );
    expect(out).toEqual({
      sector: { value: "BANKING", quote: "Kafue Bank of Commerce" },
      town: { value: "Kafue", quote: "Kafue Bank of Commerce" },
      phone: { value: "+260 211 555 010", quote: "Call +260 211 555 010 or info@kbc.example" },
      email: { value: "info@kbc.example", quote: "Call +260 211 555 010 or info@kbc.example" },
    });
  });

  it("finds nothing in text without those words", () => {
    expect(companyProfileByRules("We grow maize.")).toEqual({});
  });
});

describe("tenderByRules", () => {
  it("reads reference, closing date, value, currency, bid security and email", () => {
    const out = valuesOf(
      tenderByRules(`Tender No: ABC/ICT/2026/001
Estimated budget: K2.5 million.
A bid security of K50,000 must accompany each bid.
Bids must be submitted not later than 15 December 2026 at 10:00 hours.
Clarifications to tenders@abc.example`),
    );
    expect(out).toEqual({
      reference: "ABC/ICT/2026/001",
      closingDate: "15 december 2026",
      estimatedValue: 2500000,
      currency: "ZMW",
      bidSecurity: 50000,
      clarificationEmail: "tenders@abc.example",
    });
  });

  it("reads dollar amounts and numeric dates", () => {
    const out = valuesOf(
      tenderByRules("Estimated value: USD 120,000. Bid bond US$ 2,400. Closing date: 12/01/2027."),
    );
    expect(out).toEqual({
      estimatedValue: 120000,
      currency: "USD",
      bidSecurity: 2400,
      closingDate: "12/01/2027",
    });
  });

  it("reads a thousand scale", () => {
    expect(valuesOf(tenderByRules("Budget: K450 thousand.")).estimatedValue).toBe(450000);
  });

  it("finds nothing in text without those words", () => {
    expect(tenderByRules("Supply of chairs.")).toEqual({});
  });
});

describe("scoring", () => {
  it("sameValue compares text after normalising and numbers exactly", () => {
    expect(sameValue("Mansa ", "mansa")).toBe(true);
    expect(sameValue("K1,200", "k1200")).toBe(true);
    expect(sameValue(1200, 1200)).toBe(true);
    expect(sameValue(1200, 1201)).toBe(false);
    expect(sameValue(undefined, "x")).toBe(false);
    expect(sameValue("x", null)).toBe(false);
  });

  it("scoreFields counts right, wrong and missing values per field", () => {
    const out = scoreFields(
      [
        { expected: { town: "Mansa", phone: "1" }, actual: { town: "Mansa" } },
        { expected: { town: "Kitwe" }, actual: { town: "Ndola", phone: "2" } },
        { expected: {}, actual: {} },
      ],
      ["town", "phone", "email"],
    );
    expect(out.town).toEqual({ tp: 1, fp: 1, fn: 1, precision: 0.5, recall: 0.5 });
    expect(out.phone).toEqual({ tp: 0, fp: 1, fn: 1, precision: 0, recall: 0 });
    expect(out.email).toEqual({ tp: 0, fp: 0, fn: 0, precision: 1, recall: 1 });
  });

  it("scoreLabels counts per label, a null answer counting as missed", () => {
    const out = scoreLabels(
      [
        { expected: "SALES", actual: "SALES" },
        { expected: "SALES", actual: "SPAM" },
        { expected: "SPAM", actual: null },
      ],
      ["SALES", "SPAM"] as const,
    );
    expect(out.SALES).toEqual({ tp: 1, fp: 0, fn: 1, precision: 1, recall: 0.5 });
    expect(out.SPAM).toEqual({ tp: 0, fp: 1, fn: 1, precision: 0, recall: 0 });
  });

  it("valuesOf drops the quotes and empty fields", () => {
    expect(valuesOf({ a: { value: 1 }, b: undefined })).toEqual({ a: 1 });
  });
});
