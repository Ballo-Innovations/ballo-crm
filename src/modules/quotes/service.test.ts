import type { QuoteStatus } from "@prisma/client";
import { describe, expect, it } from "vitest";

import { priceQuote, type PricedProduct } from "@/modules/pricing/service";

import {
  OPEN_TO_BUYER,
  QUOTE_STATUS_LABEL,
  QUOTE_TRANSITIONS,
  annualValueOf,
  canMove,
  canSend,
  defaultValidUntil,
  effectiveStatus,
  isEditable,
  isExpired,
  quoteLabel,
  quoteMessage,
  withLink,
} from "./service";
import { hashToken, looksLikeToken, newQuoteToken } from "./token";

const ALL = Object.keys(QUOTE_TRANSITIONS) as QuoteStatus[];

describe("quote transitions (E15-04)", () => {
  it("move Draft -> Sent -> Viewed -> Accepted", () => {
    expect(canMove("DRAFT", "SENT")).toBe(true);
    expect(canMove("SENT", "VIEWED")).toBe(true);
    expect(canMove("VIEWED", "ACCEPTED")).toBe(true);
  });

  it("let a sent or viewed quote be declined or expire", () => {
    for (const from of ["SENT", "VIEWED"] as const) {
      expect(canMove(from, "DECLINED")).toBe(true);
      expect(canMove(from, "EXPIRED")).toBe(true);
    }
  });

  it("never leave an answered or expired quote", () => {
    for (const from of ["ACCEPTED", "DECLINED", "EXPIRED"] as const) {
      for (const to of ALL) expect(canMove(from, to)).toBe(false);
    }
  });

  it("never accept or decline a draft, nor go back to draft once sent", () => {
    expect(canMove("DRAFT", "ACCEPTED")).toBe(false);
    expect(canMove("DRAFT", "DECLINED")).toBe(false);
    expect(canMove("SENT", "DRAFT")).toBe(false);
    expect(canMove("VIEWED", "SENT")).toBe(false);
  });

  it("has a label for every status", () => {
    for (const s of ALL) expect(QUOTE_STATUS_LABEL[s]).toBeTruthy();
  });

  it("edits only drafts; sends drafts and open quotes again", () => {
    expect(ALL.filter(isEditable)).toEqual(["DRAFT"]);
    expect(ALL.filter(canSend).sort()).toEqual(["APPROVED", "DRAFT", "SENT", "VIEWED"]);
    expect([...OPEN_TO_BUYER]).toEqual(["SENT", "VIEWED"]);
  });
});

describe("expiry", () => {
  const validUntil = new Date("2026-12-10T00:00:00.000Z");

  it("holds through the whole last day", () => {
    expect(isExpired(validUntil, new Date("2026-12-10T21:59:59.000Z"))).toBe(false);
    expect(isExpired(validUntil, new Date("2026-12-11T00:00:00.000Z"))).toBe(true);
  });

  it("shows an open quote past its date as expired, leaves others alone", () => {
    const late = new Date("2026-12-12T08:00:00.000Z");
    expect(effectiveStatus({ status: "SENT", validUntil }, late)).toBe("EXPIRED");
    expect(effectiveStatus({ status: "VIEWED", validUntil }, late)).toBe("EXPIRED");
    expect(effectiveStatus({ status: "ACCEPTED", validUntil }, late)).toBe("ACCEPTED");
    expect(effectiveStatus({ status: "DRAFT", validUntil }, late)).toBe("DRAFT");
    expect(effectiveStatus({ status: "SENT", validUntil }, new Date("2026-12-09"))).toBe("SENT");
  });

  it("defaults to 30 days from today", () => {
    expect(defaultValidUntil(new Date("2026-12-03T15:00:00Z"))).toBe("2027-01-02");
  });
});

describe("labels, tokens and the message", () => {
  it("numbers quotes Q-0007, with the version from the second", () => {
    expect(quoteLabel(7, 1)).toBe("Q-0007");
    expect(quoteLabel(7, 2)).toBe("Q-0007 v2");
    expect(quoteLabel(12345, 1)).toBe("Q-12345");
  });

  it("stores only a hash of the token", () => {
    const token = newQuoteToken();
    expect(looksLikeToken(token)).toBe(true);
    expect(hashToken(token)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashToken(token)).not.toContain(token);
    expect(hashToken(token)).toBe(hashToken(token));
    expect(newQuoteToken()).not.toBe(token);
    expect(looksLikeToken("short")).toBe(false);
    expect(looksLikeToken("../../etc/passwd-aaaaaaaaaaaaaaa")).toBe(false);
  });

  it("puts the link where {link} is, or at the end", () => {
    const msg = quoteMessage({
      contactFirstName: "Mwila",
      sellerName: "Luangwa Networks",
      label: "Q-0003",
      total: "K120,000",
      validUntil: "2 Jan 2027",
    });
    expect(msg).toContain("Hello Mwila,");
    expect(msg).toContain("Q-0003");
    expect(withLink(msg, "https://x/quote/abc")).toContain("here: https://x/quote/abc");
    expect(withLink("See you soon", "https://x/quote/abc")).toBe(
      "See you soon\nhttps://x/quote/abc",
    );
  });
});

describe("totals and the deal's annual value", () => {
  const products: PricedProduct[] = [
    { code: "FIBRE", name: "Fibre 100", listPrice: 1_200_000, setupFee: 50_000, rules: [] },
    { code: "COLO", name: "Colocation rack", listPrice: 2_400_000, setupFee: 0, rules: [] },
  ];

  it("a quote's total is the sum of its lines", () => {
    const q = priceQuote(products, [
      { productCode: "FIBRE", quantity: 2, termMonths: 24, manualDiscount: 10_000 },
      { productCode: "COLO", quantity: 1, termMonths: 12 },
    ]);
    expect(q.total).toBe(q.lines.reduce((s, l) => s + l.total, 0));
    expect(q.listTotal - q.discountTotal + q.setupTotal).toBe(q.total);
  });

  it("annualises each line's recurring amount and leaves out setup fees", () => {
    // 2 x Fibre for 24 months: 4,800,000 - 10,000 = 4,790,000 for two years -> 2,395,000 a year.
    // 1 x Colo for 12 months: 2,400,000.
    const q = priceQuote(products, [
      { productCode: "FIBRE", quantity: 2, termMonths: 24, manualDiscount: 10_000 },
      { productCode: "COLO", quantity: 1, termMonths: 12 },
    ]);
    expect(annualValueOf(q.lines)).toBe(2_395_000 + 2_400_000);
  });
});
