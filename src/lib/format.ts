import {
  DEFAULT_TIME_ZONE,
  formatDate,
  formatDateRange,
  formatDateTime,
  formatRelative,
  formatTime,
  formatWeekday,
  toISODate,
  type DateInput,
} from "./dates";
import { DEFAULT_CURRENCY, currencySymbol, formatMoney, fromMinorUnits } from "./money";

/**
 * An organisation's locale (E12-16): the ISO 4217 currency its money is stored and shown in,
 * and the IANA time zone its dates are shown in. Read once per request (server:
 * `getOrganisationLocale`; client: `useFormat`) and passed in, never read from a global, so the
 * formatters stay pure.
 */
export type OrganisationLocale = { currency: string; timeZone: string };

export const DEFAULT_LOCALE: OrganisationLocale = {
  currency: DEFAULT_CURRENCY,
  timeZone: DEFAULT_TIME_ZONE,
};

/**
 * The one organisation-aware formatter: money in the organisation's currency and dates in its
 * time zone, with the rules of the design system. `formatFor(locale).money(25_000_000)` is
 * "K250,000" for a kwacha organisation and "$250,000" for a dollar one.
 */
export function formatFor(locale: OrganisationLocale) {
  const { currency, timeZone } = locale;
  const zone = { timeZone, homeZone: timeZone };
  return {
    currency,
    timeZone,
    /** "K", "$", "KSh": for a field label such as "Annual value (K)". */
    symbol: currencySymbol(currency),
    /** Exact, whole units: "K6,400,000". */
    money: (minor: number) => formatMoney(minor, currency),
    /** KPIs, cards and charts: "K6.4M". */
    moneyCompact: (minor: number) => formatMoney(minor, currency, { compact: true }),
    /** Minor units as a plain number in the main unit, for a form field: 25000050 -> 250000.5. */
    major: (minor: number) => fromMinorUnits(minor, currency),
    /** "23 Nov 2026", or "23 Nov" with `year: false`. */
    date: (at: DateInput, opts: { year?: boolean } = {}) => formatDate(at, { ...opts, ...zone }),
    /**
     * A calendar date stored as midnight UTC (a deal's close date, a contract's or service's
     * start and end): the same day in every zone, so it is never shifted to the day before.
     */
    day: (at: DateInput, opts: { year?: boolean } = {}) =>
      formatDate(at, { ...opts, timeZone: "UTC" }),
    /** "Thu 26 Nov". */
    weekday: (at: DateInput) => formatWeekday(at, zone),
    /** "10:42". */
    time: (at: DateInput) => formatTime(at, zone),
    /** "23 Nov 2026, 10:42". */
    dateTime: (at: DateInput) => formatDateTime(at, zone),
    /** "5 min ago", "in 3 days", then the date. */
    relative: (at: DateInput, now?: DateInput) => formatRelative(at, now, zone),
    /** "1–7 Dec 2026". */
    dateRange: (start: DateInput, end: DateInput) => formatDateRange(start, end, zone),
    /** The calendar date in the zone, "2026-11-23": date inputs, exports and the API. */
    isoDate: (at: DateInput) => toISODate(at, zone),
  };
}

export type Formatter = ReturnType<typeof formatFor>;
