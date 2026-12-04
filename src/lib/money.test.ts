import { describe, expect, it } from "vitest";

import {
  currencySymbol,
  formatMoney,
  formatZMW,
  formatZMWCompact,
  fromMinorUnits,
  isCurrency,
  minorUnitDigits,
  parseMajorAmount,
  parseMoney,
  toMinorUnits,
} from "./money";

describe("minor units (E12-16)", () => {
  it("come from the currency: two for kwacha and dollars, none for yen, three for dinar", () => {
    expect(minorUnitDigits("ZMW")).toBe(2);
    expect(minorUnitDigits("USD")).toBe(2);
    expect(minorUnitDigits("JPY")).toBe(0);
    expect(minorUnitDigits("KWD")).toBe(3);
  });

  it("convert typed amounts both ways without changing currency", () => {
    expect(toMinorUnits(250_000.5, "ZMW")).toBe(25_000_050);
    expect(toMinorUnits(250_000, "JPY")).toBe(250_000);
    expect(toMinorUnits(1.234, "KWD")).toBe(1_234);
    expect(fromMinorUnits(25_000_050, "ZMW")).toBe(250_000.5);
    expect(fromMinorUnits(250_000, "JPY")).toBe(250_000);
  });
});

describe("formatMoney", () => {
  it("formats minor units in the currency given", () => {
    expect(formatMoney(640_000_000, "ZMW")).toBe("K6,400,000");
    expect(formatMoney(640_000_000, "USD")).toBe("$6,400,000");
    expect(formatMoney(640_000_000, "JPY")).toBe("¥640,000,000");
    expect(formatMoney(640_000_000, "USD", { compact: true })).toBe("$6.4M");
  });

  it("falls back to the ISO code, with a space, for a currency without a listed sign", () => {
    expect(currencySymbol("CHF")).toBe("CHF");
    expect(formatMoney(120_000, "CHF")).toBe("CHF 1,200");
  });
});

describe("parseMoney", () => {
  it("reads typed amounts with or without the sign", () => {
    expect(parseMoney("250,000", "ZMW")).toBe(25_000_000);
    expect(parseMoney("K 250 000.50", "ZMW")).toBe(25_000_050);
    expect(parseMoney("ZMW250000", "ZMW")).toBe(25_000_000);
    expect(parseMoney("$1,200.5", "USD")).toBe(120_050);
    expect(parseMoney("¥1,200", "JPY")).toBe(1_200);
  });

  it("refuses more decimals than the currency has, and anything that is not an amount", () => {
    expect(parseMoney("1,200.5", "JPY")).toBeNull();
    expect(parseMoney("10.123", "ZMW")).toBeNull();
    expect(parseMoney("ten", "ZMW")).toBeNull();
    expect(parseMoney("-5", "ZMW")).toBeNull();
  });
});

describe("parseMajorAmount", () => {
  it("reads a typed amount in the main unit, with or without a sign or code", () => {
    expect(parseMajorAmount("1,250,000")).toBe(1_250_000);
    expect(parseMajorAmount("K 250 000.50")).toBe(250_000.5);
    expect(parseMajorAmount("$1,200.5")).toBe(1_200.5);
    expect(parseMajorAmount("ZMW12")).toBe(12);
    expect(parseMajorAmount(48_000)).toBe(48_000);
  });

  it("is NaN for a negative, blank or non-number amount", () => {
    for (const bad of ["-5", "", "lots", "1.2345", -1, null]) {
      expect(parseMajorAmount(bad)).toBeNaN();
    }
  });
});

describe("isCurrency", () => {
  it("accepts ISO 4217 codes Intl knows, and nothing else", () => {
    expect(isCurrency("ZMW")).toBe(true);
    expect(isCurrency("USD")).toBe(true);
    expect(isCurrency("usd")).toBe(false);
    expect(isCurrency("XYZ")).toBe(false);
    expect(isCurrency(undefined)).toBe(false);
  });
});

describe("formatZMW", () => {
  it("formats integer ngwee as whole kwacha with no space", () => {
    expect(formatZMW(640_000_000)).toBe("K6,400,000");
    expect(formatZMW(35_000_000)).toBe("K350,000");
  });

  it("handles zero and negatives with a true minus sign", () => {
    expect(formatZMW(0)).toBe("K0");
    expect(formatZMW(-1_200_000)).toBe("−K12,000");
  });
});

describe("formatZMWCompact", () => {
  it.each([
    [640_000_000, "K6.4M"],
    [45_000_000, "K450K"],
    [120_000_000_000, "K1.2B"],
    [500_000_000, "K5M"],
    [99_995_000, "K1M"],
    [95_000, "K950"],
    [0, "K0"],
    [-640_000_000, "−K6.4M"],
  ])("%i ngwee -> %s", (ngwee, out) => {
    expect(formatZMWCompact(ngwee)).toBe(out);
  });
});
