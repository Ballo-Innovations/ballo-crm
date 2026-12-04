/**
 * Money (ADR-003, E12-16). Amounts are stored as integer minor units of the organisation's
 * currency (ngwee for kwacha, cents for dollars, whole yen for yen) and are never converted
 * between currencies. Rules: docs/03-design/01-design-system.md "Numbers, dates and text".
 * Pure and client-safe. Organisation data is formatted with `formatMoney` (or `formatFor` in
 * `src/lib/format.ts`, which binds the organisation's locale); `formatZMW` is for BalloCRM's
 * own prices, which are always in kwacha.
 */

const MINUS = "−";

/** The currency BalloCRM bills in, whatever an organisation shows its own data in (E12-10). */
export const BILLING_CURRENCY = "ZMW";

/** The currency a new organisation starts with. */
export const DEFAULT_CURRENCY = "ZMW";

/**
 * Symbols shown before an amount. Kwacha keeps the plain "K" of the design system; the rest are
 * the usual local signs. A currency not listed shows its ISO code ("CHF 1,200"). A fixed table
 * rather than Intl's, so the server and every browser print the same thing.
 */
const SYMBOLS: Record<string, string> = {
  ZMW: "K",
  USD: "$",
  EUR: "€",
  GBP: "£",
  ZAR: "R",
  BWP: "P",
  NGN: "₦",
  GHS: "GH₵",
  KES: "KSh",
  UGX: "USh",
  TZS: "TSh",
  RWF: "RF",
  MWK: "MK",
  MZN: "MT",
  NAD: "N$",
  AOA: "Kz",
  ZWG: "ZiG",
  CDF: "FC",
  ETB: "Br",
  EGP: "E£",
  MAD: "MAD",
  XOF: "CFA",
  XAF: "FCFA",
  INR: "₹",
  CNY: "¥",
  JPY: "¥",
  AUD: "A$",
  CAD: "C$",
  AED: "AED",
};

const digitsCache = new Map<string, number>();

/** Whether Intl knows this ISO 4217 code (uppercase, three letters). */
export function isCurrency(code: unknown): code is string {
  if (typeof code !== "string" || !/^[A-Z]{3}$/.test(code)) return false;
  return Intl.supportedValuesOf("currency").includes(code);
}

/** Digits after the decimal point in the currency's minor unit: ZMW 2, JPY 0, KWD 3 (Intl). */
export function minorUnitDigits(currency: string): number {
  let d = digitsCache.get(currency);
  if (d === undefined) {
    d = new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions()
      .maximumFractionDigits as number;
    digitsCache.set(currency, d);
  }
  return d;
}

/** A typed amount in the currency's main unit (250000.5 kwacha) as integer minor units. */
export function toMinorUnits(major: number, currency: string): number {
  return Math.round(major * 10 ** minorUnitDigits(currency));
}

/** Integer minor units as an amount in the main unit, for a form field or an export. */
export function fromMinorUnits(minor: number, currency: string): number {
  return minor / 10 ** minorUnitDigits(currency);
}

/** The sign shown before an amount: "K", "$", "KSh", or the ISO code. */
export function currencySymbol(currency: string): string {
  return SYMBOLS[currency] ?? currency;
}

/** "K" and "$" sit against the number; a word-like symbol ("KSh", "CHF") gets a space. */
function prefix(currency: string): string {
  const symbol = currencySymbol(currency);
  return /[A-Za-z]{2,}$/.test(symbol) ? `${symbol} ` : symbol;
}

/** The currency's English name, "Zambian Kwacha"; the code when Intl has none. */
export function currencyName(currency: string): string {
  try {
    return new Intl.DisplayNames(["en"], { type: "currency" }).of(currency) ?? currency;
  } catch {
    return currency;
  }
}

const whole = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const UNITS = ["K", "M", "B"] as const;

/** Whole units in compact form: 6.4M, 450K, 1.2B (one decimal, .0 dropped). */
function compact(units: number): string {
  if (units < 1000) return String(Math.round(units));
  let i = Math.min(Math.floor(Math.log10(units) / 3) - 1, UNITS.length - 1);
  let v = Math.round(units / 1000 ** (i + 1) / 0.1) * 0.1;
  // 999,950 rounds to 1000K: show it as 1M instead
  if (v >= 1000 && i < UNITS.length - 1) {
    i += 1;
    v = 1;
  }
  const n = Number.isInteger(Math.round(v * 10) / 10) ? Math.round(v) : v.toFixed(1);
  return `${n}${UNITS[i]}`;
}

/**
 * Integer minor units in the organisation's currency, in whole main units:
 * 640000000 ZMW -> "K6,400,000", 640000000 USD -> "$6,400,000", 640000000 JPY -> "¥640,000,000".
 * `compact` for KPIs, cards and charts: "K6.4M", "$450K". Negative with a true minus: "−K12,000".
 * Never format a float, and never convert: the stored number is in this currency.
 */
export function formatMoney(
  minor: number,
  currency: string,
  opts: { compact?: boolean } = {},
): string {
  const sign = minor < 0 ? MINUS : "";
  const units = Math.abs(minor) / 10 ** minorUnitDigits(currency);
  const n = opts.compact ? compact(units) : whole.format(Math.round(units));
  return `${sign}${prefix(currency)}${n}`;
}

/**
 * An amount as typed ("250,000", "K 250 000.50", "$1,200.5") -> integer minor units, or null
 * when it is not a number with at most the currency's decimals. A leading symbol or ISO code is
 * ignored. Zero is allowed; the caller decides whether it must be positive.
 */
export function parseMoney(input: string, currency: string): number | null {
  const symbol = currencySymbol(currency).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const cleaned = input
    .trim()
    .replace(new RegExp(`^(${currency}|${symbol})`, "i"), "")
    .replace(/[\s,]/g, "");
  const digits = minorUnitDigits(currency);
  const pattern = digits > 0 ? new RegExp(`^\\d+(\\.\\d{1,${digits}})?$`) : /^\d+$/;
  if (!pattern.test(cleaned)) return null;
  const minor = toMinorUnits(Number(cleaned), currency);
  return Number.isSafeInteger(minor) ? minor : null;
}

/**
 * A typed amount in the main unit, before the organisation's currency is known (form fields and
 * the API): a number, or text such as "250,000", "K 250 000.50" or "$1,200.5". A leading sign
 * or code is ignored. NaN when it is not a non-negative amount with at most three decimals (the
 * most any currency has); `toMinorUnits` then stores it in the organisation's currency.
 */
export function parseMajorAmount(value: unknown): number {
  if (typeof value === "number") return Number.isFinite(value) && value >= 0 ? value : NaN;
  if (typeof value !== "string") return NaN;
  const clean = value
    .trim()
    .replace(/^[^\d\s.,-]{1,4}\s*/, "")
    .replace(/[\s,]/g, "");
  return /^\d+(\.\d{1,3})?$/.test(clean) ? Number(clean) : NaN;
}

/**
 * BalloCRM's own prices (plans, billing, the marketing site): always kwacha (E12-10), whatever
 * currency the paying organisation shows its own data in. Organisation data uses `formatMoney`.
 * 640000000 -> "K6,400,000".
 */
export function formatZMW(ngwee: number): string {
  return formatMoney(ngwee, BILLING_CURRENCY);
}

/** Compact kwacha for BalloCRM's own figures: K6.4M, K450K, K1.2B. */
export function formatZMWCompact(ngwee: number): string {
  return formatMoney(ngwee, BILLING_CURRENCY, { compact: true });
}
