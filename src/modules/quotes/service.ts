// quotes module - the pure rules for quotes (E15-04): statuses, numbers, expiry, tokens and the
// message that carries the link. Prices come from the pricing module's priceQuote.

import type { QuoteStatus, Role } from "@prisma/client";

/**
 * Where a quote may go from each status. PENDING_APPROVAL and APPROVED belong to discount
 * approvals (E15-05); a quote that needs none goes straight from DRAFT to SENT.
 */
export const QUOTE_TRANSITIONS: Record<QuoteStatus, readonly QuoteStatus[]> = {
  DRAFT: ["PENDING_APPROVAL", "SENT"],
  PENDING_APPROVAL: ["APPROVED", "DRAFT"],
  APPROVED: ["SENT", "DRAFT"],
  SENT: ["VIEWED", "ACCEPTED", "DECLINED", "EXPIRED"],
  VIEWED: ["ACCEPTED", "DECLINED", "EXPIRED"],
  ACCEPTED: [],
  DECLINED: [],
  EXPIRED: [],
};

export function canMove(from: QuoteStatus, to: QuoteStatus): boolean {
  return QUOTE_TRANSITIONS[from].includes(to);
}

export const QUOTE_STATUS_LABEL: Record<QuoteStatus, string> = {
  DRAFT: "Draft",
  PENDING_APPROVAL: "Waiting for approval",
  APPROVED: "Approved",
  SENT: "Sent",
  VIEWED: "Viewed",
  ACCEPTED: "Accepted",
  DECLINED: "Declined",
  EXPIRED: "Expired",
};

/**
 * Only a quote that has not gone out is edited; once sent, a change is a new version. Editing
 * an approved or pending quote takes it back to Draft, so it needs approval again (E15-05).
 */
export function isEditable(status: QuoteStatus): boolean {
  return status === "DRAFT" || status === "PENDING_APPROVAL" || status === "APPROVED";
}

/** Statuses the buyer can still answer. */
export const OPEN_TO_BUYER: readonly QuoteStatus[] = ["SENT", "VIEWED"];

/** A sent quote that can be sent again (a fresh link) without a new version. */
export function canSend(status: QuoteStatus): boolean {
  return status === "DRAFT" || status === "APPROVED" || OPEN_TO_BUYER.includes(status);
}

/** "Q-0007", or "Q-0007 v2" from the second version on. */
export function quoteLabel(number: number, version: number): string {
  const base = `Q-${String(number).padStart(4, "0")}`;
  return version > 1 ? `${base} v${version}` : base;
}

const DAY = 86_400_000;

/**
 * `validUntil` is the last day the quote holds (stored as that day's midnight UTC): it expires
 * when that whole day has passed.
 */
export function isExpired(validUntil: Date, now: Date): boolean {
  return now.getTime() >= validUntil.getTime() + DAY;
}

/** The status as of now: an open quote past its date is expired even before anyone saves it. */
export function effectiveStatus(
  quote: { status: QuoteStatus; validUntil: Date },
  now: Date,
): QuoteStatus {
  if (OPEN_TO_BUYER.includes(quote.status) && isExpired(quote.validUntil, now)) return "EXPIRED";
  return quote.status;
}

/** The default validity: 30 days from today, as a date. */
export function defaultValidUntil(now: Date): string {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 30));
  return d.toISOString().slice(0, 10);
}

/**
 * The deal's annual value from the accepted lines: each line's recurring amount (without the
 * one-off setup fee) brought to twelve months. The deal's amount is an annual value
 * (Opportunity.amount), so a 36-month line counts a third of its total.
 */
export function annualValueOf(
  lines: readonly { total: number; setupFee: number; termMonths: number }[],
): number {
  return lines.reduce(
    (sum, l) => sum + Math.round(((l.total - l.setupFee) * 12) / Math.max(1, l.termMonths)),
    0,
  );
}

export type QuoteChannel = "EMAIL" | "SMS" | "LINK";

/** The message the composer starts with; the rep may change it before sending. */
export function quoteMessage(input: {
  contactFirstName: string;
  sellerName: string;
  label: string;
  total: string;
  validUntil: string;
}): string {
  const hello = input.contactFirstName ? `Hello ${input.contactFirstName},` : "Hello,";
  return `${hello} here is quote ${input.label} from ${input.sellerName} for ${input.total}, valid until ${input.validUntil}. Read it and accept or decline here: {link}`;
}

/** The composer's message with the link in place (added at the end when the rep removed it). */
export function withLink(message: string, link: string): string {
  return message.includes("{link}") ? message.replaceAll("{link}", link) : `${message}\n${link}`;
}

// ---------- Discount limits and approval (E15-05) ----------

/**
 * The largest hand-given discount each role may send without approval, in basis points of the
 * priced total (1000 = 10%). An organisation may set its own per role; these are the defaults.
 */
export const DEFAULT_DISCOUNT_LIMITS: Record<Role, number> = {
  ADMIN: 10_000,
  MANAGER: 2_000,
  REP: 1_000,
  MARKETING: 0,
  LEGAL: 0,
  READONLY: 0,
};

/** Roles that may approve another person's quote, up to their own limit. */
export const APPROVER_ROLES: readonly Role[] = ["ADMIN", "MANAGER"];

export function limitFor(role: Role, overrides: Partial<Record<Role, number>> = {}): number {
  return overrides[role] ?? DEFAULT_DISCOUNT_LIMITS[role];
}

/**
 * The hand-given discount as basis points of the priced total: what the lines cost after the
 * catalogue's own rules (which are policy, not the rep's choice), before the rep's discounts.
 * Setup fees are left out of both.
 */
export function manualDiscountBps(
  lines: readonly { listTotal: number; ruleDiscount: number; manualDiscount: number }[],
): number {
  const priced = lines.reduce((s, l) => s + l.listTotal - l.ruleDiscount, 0);
  const manual = lines.reduce((s, l) => s + l.manualDiscount, 0);
  if (priced <= 0 || manual <= 0) return 0;
  return Math.round((manual * 10_000) / priced);
}

export function needsApproval(discountBps: number, limitBps: number): boolean {
  return discountBps > limitBps;
}

/** "12.5%" from basis points. */
export function percentLabel(bps: number): string {
  return `${Number((bps / 100).toFixed(2))}%`;
}
