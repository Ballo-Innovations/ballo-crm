// payments module - money from customers (E21-15): pledges, recurring payments and receipts.
//
// Pure business logic - no DB access, no I/O. Unit tests live next to this file.
// Not the billing module: that is what an organisation pays for BalloCRM itself.

import { PaymentStatus, PledgeFrequency, PledgeStatus } from "@prisma/client";

import { addMonths } from "@/modules/billing/service";
import { plainAmount, toCsv } from "@/modules/csv/service";

const DAY = 86_400_000;

export const FREQUENCIES = Object.values(PledgeFrequency);

export const FREQUENCY_LABEL: Record<PledgeFrequency, string> = {
  ONCE: "Once",
  WEEKLY: "Every week",
  MONTHLY: "Every month",
  QUARTERLY: "Every quarter",
  YEARLY: "Every year",
};

/** "K500 every month", "K500 once": how a pledge reads after its amount. */
export const FREQUENCY_SUFFIX: Record<PledgeFrequency, string> = {
  ONCE: "once",
  WEEKLY: "every week",
  MONTHLY: "every month",
  QUARTERLY: "every quarter",
  YEARLY: "every year",
};

export const PLEDGE_STATUS_LABEL: Record<PledgeStatus, string> = {
  ACTIVE: "Active",
  PAUSED: "Paused",
  ENDED: "Ended",
};

export const PAYMENT_STATUS_LABEL: Record<PaymentStatus, string> = {
  PENDING: "Waiting for approval",
  PAID: "Paid",
  FAILED: "Failed",
  ABANDONED: "Not approved",
};

/** How a payment was made. MOBILE_MONEY is requested through the provider; the rest by hand. */
export const MANUAL_METHODS = ["CASH", "BANK", "OTHER"] as const;
export type ManualMethod = (typeof MANUAL_METHODS)[number];
export const MOBILE_MONEY = "MOBILE_MONEY";
export const METHOD_LABEL: Record<string, string> = {
  MOBILE_MONEY: "Mobile money",
  CASH: "Cash",
  BANK: "Bank transfer",
  OTHER: "Other",
};
export const methodLabel = (method: string) => METHOD_LABEL[method] ?? method;

/** The provider name of a payment recorded by hand. */
export const MANUAL_PROVIDER = "manual";

/** The due date one period after `due`; a one-off has no next one. */
export function nextDueAfter(due: Date, frequency: PledgeFrequency): Date | null {
  switch (frequency) {
    case "ONCE":
      return null;
    case "WEEKLY":
      return new Date(due.getTime() + 7 * DAY);
    case "MONTHLY":
      return addMonths(due, 1);
    case "QUARTERLY":
      return addMonths(due, 3);
    case "YEARLY":
      return addMonths(due, 12);
  }
}

/**
 * What a paid collection does to its pledge. The due date moves on one period from the date it
 * was due (not from the day it was paid, so paying late does not shift the schedule); a pledge
 * paid before it had a due date counts from the payment. A one-off ends.
 */
export function afterPayment(
  pledge: { frequency: PledgeFrequency; nextDueAt: Date | null; status: PledgeStatus },
  paidAt: Date,
): { nextDueAt: Date | null; status: PledgeStatus } {
  if (pledge.frequency === "ONCE") return { nextDueAt: null, status: PledgeStatus.ENDED };
  if (pledge.status === PledgeStatus.ENDED) return { nextDueAt: null, status: pledge.status };
  return {
    nextDueAt: nextDueAfter(pledge.nextDueAt ?? paidAt, pledge.frequency),
    status: pledge.status,
  };
}

export type DueState = "none" | "upcoming" | "due" | "overdue";

/** Days after its due date before a collection counts as overdue, not just due. */
export const OVERDUE_AFTER_DAYS = 3;

/**
 * Where an active pledge stands today: nothing to collect (paused, ended, no date), not yet
 * due, due (from its date), or overdue (more than three days past it).
 */
export function dueState(
  pledge: { status: PledgeStatus; nextDueAt: Date | null },
  now: Date,
): DueState {
  if (pledge.status !== PledgeStatus.ACTIVE || !pledge.nextDueAt) return "none";
  const late = now.getTime() - pledge.nextDueAt.getTime();
  if (late < 0) return "upcoming";
  return late > OVERDUE_AFTER_DAYS * DAY ? "overdue" : "due";
}

/** RCT-2026-0007: the year it was paid and its number among the organisation's receipts. */
export function receiptNumber(year: number, sequence: number): string {
  return `RCT-${year}-${String(sequence).padStart(4, "0")}`;
}

/** Our reference for a collection: unique across the platform, safe in a URL, under 40 chars. */
export function collectionReference(now: Date, random: string): string {
  return `BCRM-C-${now.getTime().toString(36).toUpperCase()}-${random.toUpperCase()}`;
}

/** What the payer reads on their phone: who is asking and what for, kept short. */
export function collectionNarration(organisation: string, purpose: string): string {
  const text = `${organisation.trim()}: ${purpose.trim()}`;
  return text.length > 60 ? `${text.slice(0, 57).trimEnd()}...` : text;
}

/** The provider takes whole main units only (whole kwacha): no ngwee part. */
export function isWholeMainUnits(amount: number, minorPerMain = 100): boolean {
  return amount > 0 && amount % minorPerMain === 0;
}

/** The first instant of the UTC month `now` is in, and of the month after. */
export function monthBounds(now: Date): { start: Date; end: Date } {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  return { start, end };
}

export type TotalsInput = {
  payments: readonly { status: PaymentStatus; amount: number; paidAt: Date | null }[];
  pledges: readonly { status: PledgeStatus; amount: number; nextDueAt: Date | null }[];
};

export type PaymentTotals = {
  /** Paid since the 1st of this month, and in the month before. */
  collectedThisMonth: number;
  collectedLastMonth: number;
  /** Active pledges falling due from now to the end of this month. */
  dueThisMonth: { count: number; amount: number };
  /** Active pledges past their due date by more than three days. */
  overdue: { count: number; amount: number };
  /** Requests waiting on a phone. */
  pending: { count: number; amount: number };
};

/** The figures above the lists and on the dashboard. */
export function paymentTotals(input: TotalsInput, now: Date): PaymentTotals {
  const { start, end } = monthBounds(now);
  const lastStart = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() - 1, 1));
  const paid = input.payments.filter((p) => p.status === PaymentStatus.PAID && p.paidAt);
  const sumIn = (from: Date, to: Date) =>
    paid.filter((p) => p.paidAt! >= from && p.paidAt! < to).reduce((s, p) => s + p.amount, 0);
  const waiting = input.payments.filter((p) => p.status === PaymentStatus.PENDING);
  const active = input.pledges.filter((p) => p.status === PledgeStatus.ACTIVE && p.nextDueAt);
  const overdue = active.filter((p) => dueState(p, now) === "overdue");
  const due = active.filter((p) => dueState(p, now) !== "overdue" && p.nextDueAt! < end);
  const total = (rows: readonly { amount: number }[]) => ({
    count: rows.length,
    amount: rows.reduce((s, r) => s + r.amount, 0),
  });
  return {
    collectedThisMonth: sumIn(start, end),
    collectedLastMonth: sumIn(lastStart, start),
    dueThisMonth: total(due),
    overdue: total(overdue),
    pending: total(waiting),
  };
}

export type StatementLine = {
  id: string;
  date: Date;
  purpose: string;
  method: string;
  status: PaymentStatus;
  amount: number;
  receiptNumber: string | null;
};

/** One account's statement: its payments newest first, what is paid and what is waiting. */
export function statementOf(
  payments: readonly (Omit<StatementLine, "date"> & { paidAt: Date | null; createdAt: Date })[],
): { lines: StatementLine[]; paid: number; pending: number } {
  const lines = payments
    .map(({ paidAt, createdAt, ...p }) => ({ ...p, date: paidAt ?? createdAt }))
    .sort((a, b) => b.date.getTime() - a.date.getTime());
  const sum = (status: PaymentStatus) =>
    lines.filter((l) => l.status === status).reduce((s, l) => s + l.amount, 0);
  return { lines, paid: sum(PaymentStatus.PAID), pending: sum(PaymentStatus.PENDING) };
}

/** CSV of a statement or of the payments list: one row per payment. */
export function paymentsCsv(
  rows: readonly {
    date: Date;
    account: string;
    purpose: string;
    method: string;
    status: PaymentStatus;
    amount: number;
    currency: string;
    receiptNumber: string | null;
    reference: string;
  }[],
): string {
  return toCsv(
    ["Date", "From", "For", "Method", "Status", "Amount", "Currency", "Receipt", "Reference"],
    rows.map((r) => [
      r.date.toISOString().slice(0, 10),
      r.account,
      r.purpose,
      methodLabel(r.method),
      PAYMENT_STATUS_LABEL[r.status],
      plainAmount(r.amount, r.currency),
      r.currency,
      r.receiptNumber ?? "",
      r.reference,
    ]),
  );
}

/**
 * What a payment someone has promised is called: a pledge where people give (churches, NGOs),
 * a recurring payment everywhere else (fees, rent, subscriptions).
 */
export function scheduleWords(pack: string | null | undefined): {
  one: string;
  many: string;
  tab: string;
} {
  return pack === "church" || pack === "ngo"
    ? { one: "pledge", many: "pledges", tab: "Pledges" }
    : { one: "recurring payment", many: "recurring payments", tab: "Recurring" };
}
