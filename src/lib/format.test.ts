import { describe, expect, it } from "vitest";

import { DEFAULT_LOCALE, formatFor } from "./format";

// E12-16: one organisation-aware formatter. Money is stored as integer minor units of the
// organisation's currency and is never converted; dates are UTC and shown in its time zone.

const kwacha = formatFor({ currency: "ZMW", timeZone: "Africa/Lusaka" });
const dollars = formatFor({ currency: "USD", timeZone: "America/New_York" });
const yen = formatFor({ currency: "JPY", timeZone: "Asia/Tokyo" });
const pounds = formatFor({ currency: "GBP", timeZone: "Europe/London" });

describe("formatFor: money", () => {
  it("defaults to kwacha in Lusaka", () => {
    expect(DEFAULT_LOCALE).toEqual({ currency: "ZMW", timeZone: "Africa/Lusaka" });
    expect(formatFor(DEFAULT_LOCALE).money(640_000_000)).toBe("K6,400,000");
  });

  it("shows the same stored minor units in the organisation's currency, unconverted", () => {
    expect(kwacha.money(25_000_000)).toBe("K250,000");
    expect(dollars.money(25_000_000)).toBe("$250,000");
    expect(pounds.money(25_000_000)).toBe("£250,000");
  });

  it("reads minor units by the currency's own decimals: yen has none", () => {
    expect(yen.money(25_000_000)).toBe("¥25,000,000");
    expect(yen.moneyCompact(25_000_000)).toBe("¥25M");
    expect(yen.major(1_500)).toBe(1_500);
    expect(kwacha.major(150_050)).toBe(1_500.5);
  });

  it("compacts with the currency's sign and a true minus", () => {
    expect(kwacha.moneyCompact(640_000_000)).toBe("K6.4M");
    expect(dollars.moneyCompact(45_000_000)).toBe("$450K");
    expect(dollars.moneyCompact(-640_000_000)).toBe("−$6.4M");
    expect(dollars.money(-1_200_000)).toBe("−$12,000");
  });

  it("puts a space after a word-like sign", () => {
    expect(formatFor({ currency: "KES", timeZone: "Africa/Nairobi" }).money(25_000_000)).toBe(
      "KSh 250,000",
    );
    expect(
      formatFor({ currency: "CHF", timeZone: "Europe/Zurich" }).moneyCompact(640_000_000),
    ).toBe("CHF 6.4M");
  });

  it("gives the sign for field labels", () => {
    expect(kwacha.symbol).toBe("K");
    expect(dollars.symbol).toBe("$");
  });
});

describe("formatFor: dates and times", () => {
  const at = "2026-11-23T22:42:00Z";

  it("shows the instant in the organisation's zone", () => {
    expect(kwacha.date(at)).toBe("24 Nov 2026");
    expect(kwacha.time(at)).toBe("00:42");
    expect(dollars.date(at)).toBe("23 Nov 2026");
    expect(dollars.time(at)).toBe("17:42");
    expect(dollars.dateTime(at)).toBe("23 Nov 2026, 17:42");
  });

  it("does not label a time with the zone the organisation works in", () => {
    expect(pounds.time("2026-11-23T08:42:00Z")).toBe("08:42");
    expect(pounds.time("2026-07-01T08:42:00Z")).toBe("09:42");
  });

  it("follows daylight saving in a zone that has it", () => {
    expect(dollars.time("2026-07-01T12:00:00Z")).toBe("08:00");
    expect(dollars.time("2026-12-01T12:00:00Z")).toBe("07:00");
  });

  it("shows a calendar date stored as midnight UTC on the same day in every zone", () => {
    expect(dollars.day("2026-12-31T00:00:00Z")).toBe("31 Dec 2026");
    expect(kwacha.day("2026-12-31T00:00:00Z")).toBe("31 Dec 2026");
    expect(dollars.day("2026-12-31T00:00:00Z", { year: false })).toBe("31 Dec");
  });

  it("gives the calendar date in the zone for inputs and exports", () => {
    expect(kwacha.isoDate(at)).toBe("2026-11-24");
    expect(dollars.isoDate(at)).toBe("2026-11-23");
  });

  it("ranges and weekdays use the zone too", () => {
    expect(kwacha.weekday(at)).toBe("Tue 24 Nov");
    expect(dollars.weekday(at)).toBe("Mon 23 Nov");
    expect(dollars.dateRange("2026-12-01T12:00:00Z", "2026-12-07T12:00:00Z")).toBe("1–7 Dec 2026");
  });

  it("relative times past a week fall back to the date in the zone", () => {
    const now = "2026-12-10T12:00:00Z";
    expect(kwacha.relative(at, now)).toBe("24 Nov 2026");
    expect(dollars.relative(at, now)).toBe("23 Nov 2026");
    expect(dollars.relative("2026-12-10T11:55:00Z", now)).toBe("5 min ago");
  });
});
