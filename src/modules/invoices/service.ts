// invoices module - bills raised from quotes and contracts (E21-16).
//
// Pure business logic - no DB access, no I/O. Unit tests live next to this file.

import { InvoiceStatus } from "@prisma/client";

import { plainAmount, toCsv } from "@/modules/csv/service";

const DAY = 86_400_000;

export const LINES_MAX = 40;
export const DESCRIPTION_MAX = 200;
/** A new invoice is due this many days after it is issued, unless a date is picked. */
export const DEFAULT_TERMS_DAYS = 30;
/** An owner is reminded about an overdue invoice at most this often. */
export const REMINDER_EVERY_DAYS = 7;

export type LineInput = { description: string; quantity: number; unitPrice: number };
export type LineAmount = LineInput & { amount: number };

/** INV-2026-0007: the year it was issued and its number among the organisation's invoices. */
export function invoiceNumber(year: number, sequence: number): string {
  return `INV-${year}-${String(sequence).padStart(4, "0")}`;
}

/**
 * What an invoice comes to, in minor units: each line is quantity x unit price, tax is the
 * subtotal x the rate (hundredths of a percent, rounded to the minor unit), total is both.
 */
export function invoiceTotals(
  lines: readonly LineInput[],
  taxRateBps: number,
): { lines: LineAmount[]; subtotal: number; tax: number; total: number } {
  const priced = lines.map((l) => ({ ...l, amount: l.quantity * l.unitPrice }));
  const subtotal = priced.reduce((s, l) => s + l.amount, 0);
  const tax = Math.round((subtotal * taxRateBps) / 10_000);
  return { lines: priced, subtotal, tax, total: subtotal + tax };
}

/** "16" or "16.5" as typed -> 1600 or 1650; null when it is not a rate from 0 to 100. */
export function parseTaxRate(value: unknown): number | null {
  if (value === undefined || value === null || value === "") return 0;
  const text = String(value).trim().replace(/%$/, "");
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(text)) return null;
  const bps = Math.round(Number(text) * 100);
  return bps >= 0 && bps <= 10_000 ? bps : null;
}

/** 1600 -> "16%", 1650 -> "16.5%". */
export function taxRateLabel(bps: number): string {
  return `${Number((bps / 100).toFixed(2))}%`;
}

/**
 * A quote's lines as invoice lines. A quote line's total already holds its quantity, term,
 * discounts and setup fee, so it is billed as one item at that total, with the detail in words.
 */
export function linesFromQuote(
  lines: readonly { description: string; quantity: number; termMonths: number; total: number }[],
): LineInput[] {
  return lines.map((l) => ({
    description: clip(
      `${l.description}${l.quantity > 1 ? ` x ${l.quantity}` : ""}, ${l.termMonths} ${l.termMonths === 1 ? "month" : "months"}`,
    ),
    quantity: 1,
    unitPrice: l.total,
  }));
}

/** A contract is billed as one line: its title and its annual value. */
export function linesFromContract(contract: { title: string; annualValue: number }): LineInput[] {
  return [
    {
      description: clip(`${contract.title}, annual value`),
      quantity: 1,
      unitPrice: contract.annualValue,
    },
  ];
}

const clip = (s: string) => (s.length > DESCRIPTION_MAX ? s.slice(0, DESCRIPTION_MAX) : s);

/** The stored status, with the two states that are worked out: overdue and part paid. */
export type InvoiceState = InvoiceStatus | "OVERDUE" | "PART_PAID";

export const INVOICE_STATE_LABEL: Record<InvoiceState, string> = {
  DRAFT: "Draft",
  SENT: "Sent",
  PART_PAID: "Part paid",
  OVERDUE: "Overdue",
  PAID: "Paid",
  VOID: "Void",
};

/** The end of the due date: an invoice due today is not overdue until tomorrow (UTC). */
export function isOverdue(invoice: { status: InvoiceStatus; dueDate: Date }, now: Date): boolean {
  return invoice.status === InvoiceStatus.SENT && now.getTime() >= invoice.dueDate.getTime() + DAY;
}

export function invoiceState(
  invoice: { status: InvoiceStatus; dueDate: Date; amountPaid: number },
  now: Date,
): InvoiceState {
  if (isOverdue(invoice, now)) return "OVERDUE";
  if (invoice.status === InvoiceStatus.SENT && invoice.amountPaid > 0) return "PART_PAID";
  return invoice.status;
}

/** Whole days an overdue invoice is past its due date; 0 when it is not overdue. */
export function daysOverdue(invoice: { status: InvoiceStatus; dueDate: Date }, now: Date): number {
  if (!isOverdue(invoice, now)) return 0;
  return Math.floor((now.getTime() - invoice.dueDate.getTime()) / DAY);
}

/** What the payments against an invoice make of it: the paid total and the status that follows. */
export function statusAfterPayments(
  invoice: { status: InvoiceStatus; total: number },
  paid: number,
): { amountPaid: number; status: InvoiceStatus } {
  if (invoice.status === InvoiceStatus.DRAFT || invoice.status === InvoiceStatus.VOID) {
    return { amountPaid: paid, status: invoice.status };
  }
  return {
    amountPaid: paid,
    status: paid >= invoice.total && invoice.total > 0 ? InvoiceStatus.PAID : InvoiceStatus.SENT,
  };
}

/** Whether the owner should be reminded now: overdue, and not reminded in the last week. */
export function reminderDue(
  invoice: { status: InvoiceStatus; dueDate: Date; lastReminderAt: Date | null },
  now: Date,
): boolean {
  if (!isOverdue(invoice, now)) return false;
  return (
    !invoice.lastReminderAt ||
    now.getTime() - invoice.lastReminderAt.getTime() >= REMINDER_EVERY_DAYS * DAY
  );
}

/** May its lines, tax, dates and notes still change? Only before it is sent. */
export const isEditable = (status: InvoiceStatus) => status === InvoiceStatus.DRAFT;
/** May it be voided? Anything but a paid or already void one. */
export const canVoid = (status: InvoiceStatus) =>
  status === InvoiceStatus.DRAFT || status === InvoiceStatus.SENT;

/** yyyy-mm-dd of the day `days` after `from` (UTC), for a date field's default. */
export function dayAfter(from: Date, days: number): string {
  return new Date(from.getTime() + days * DAY).toISOString().slice(0, 10);
}

export type InvoiceTotals = {
  /** Sent and not paid: how many and how much is still owed. */
  outstanding: { count: number; amount: number };
  overdue: { count: number; amount: number };
  /** Paid since the 1st of this month (UTC). */
  paidThisMonth: number;
  drafts: number;
};

export function invoiceTotalsFor(
  invoices: readonly {
    status: InvoiceStatus;
    dueDate: Date;
    total: number;
    amountPaid: number;
    paidAt: Date | null;
  }[],
  now: Date,
): InvoiceTotals {
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const sent = invoices.filter((i) => i.status === InvoiceStatus.SENT);
  const late = sent.filter((i) => isOverdue(i, now));
  const owed = (rows: typeof sent) => rows.reduce((s, i) => s + (i.total - i.amountPaid), 0);
  return {
    outstanding: { count: sent.length, amount: owed(sent) },
    overdue: { count: late.length, amount: owed(late) },
    paidThisMonth: invoices
      .filter((i) => i.status === InvoiceStatus.PAID && i.paidAt && i.paidAt >= monthStart)
      .reduce((s, i) => s + i.total, 0),
    drafts: invoices.filter((i) => i.status === InvoiceStatus.DRAFT).length,
  };
}

/** The four figures above the invoices list, in the order they are shown. */
export type InvoiceFigure = "owed" | "overdue" | "paid" | "drafts";

/**
 * The figures that have something to show. One that would read K0 or "on 0" is left out, and
 * quietInvoicesLine says it in words instead (page review: rows of zeros look broken).
 */
export function invoiceFiguresWithData(t: InvoiceTotals): InvoiceFigure[] {
  const has: [InvoiceFigure, boolean][] = [
    ["owed", t.outstanding.count > 0],
    ["overdue", t.overdue.count > 0],
    ["paid", t.paidThisMonth > 0],
    ["drafts", t.drafts > 0],
  ];
  return has.filter(([, yes]) => yes).map(([figure]) => figure);
}

/**
 * The owed and overdue figures' labels, naming what they count (page review: "Owed on 1 sent"
 * left the reader to guess): "Owed on 1 sent invoice", "Overdue on 3 invoices".
 */
export function invoiceFigureLabels(t: InvoiceTotals): { owed: string; overdue: string } {
  const invoices = (n: number) => (n === 1 ? "invoice" : "invoices");
  return {
    owed: `Owed on ${t.outstanding.count} sent ${invoices(t.outstanding.count)}`,
    overdue: `Overdue on ${t.overdue.count} ${invoices(t.overdue.count)}`,
  };
}

/**
 * What the figures left out would have shown, in one sentence: "Nothing overdue, nothing paid
 * yet this month and no drafts waiting to be sent." Nothing owed already says nothing is
 * overdue. Null when every figure has something to show.
 */
export function quietInvoicesLine(t: InvoiceTotals): string | null {
  const parts: string[] = [];
  if (t.outstanding.count === 0) parts.push("nothing owed");
  else if (t.overdue.count === 0) parts.push("nothing overdue");
  if (t.paidThisMonth === 0) parts.push("nothing paid yet this month");
  if (t.drafts === 0) parts.push("no drafts waiting to be sent");
  if (!parts.length) return null;
  const list =
    parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
  return `${list.charAt(0).toUpperCase()}${list.slice(1)}.`;
}

/**
 * The sent invoice due soonest that still owes and is not overdue yet: what comes in next.
 * Overdue ones are in the figures, not here. Null when none is waiting.
 */
export function nextInvoiceDue<
  T extends { status: InvoiceStatus; dueDate: Date; total: number; amountPaid: number },
>(invoices: readonly T[], now: Date): T | null {
  let next: T | null = null;
  for (const i of invoices) {
    if (i.status !== InvoiceStatus.SENT || isOverdue(i, now) || i.total <= i.amountPaid) continue;
    if (!next || i.dueDate.getTime() < next.dueDate.getTime()) next = i;
  }
  return next;
}

/** The invoices list as CSV: one row per invoice. */
export function invoicesCsv(
  rows: readonly {
    number: string;
    account: string;
    state: InvoiceState;
    issueDate: Date;
    dueDate: Date;
    subtotal: number;
    tax: number;
    total: number;
    amountPaid: number;
    currency: string;
  }[],
): string {
  const day = (d: Date) => d.toISOString().slice(0, 10);
  return toCsv(
    [
      "Invoice",
      "For",
      "Status",
      "Issued",
      "Due",
      "Subtotal",
      "Tax",
      "Total",
      "Paid",
      "Owing",
      "Currency",
    ],
    rows.map((r) => [
      r.number,
      r.account,
      INVOICE_STATE_LABEL[r.state],
      day(r.issueDate),
      day(r.dueDate),
      plainAmount(r.subtotal, r.currency),
      plainAmount(r.tax, r.currency),
      plainAmount(r.total, r.currency),
      plainAmount(r.amountPaid, r.currency),
      plainAmount(r.total - r.amountPaid, r.currency),
      r.currency,
    ]),
  );
}
