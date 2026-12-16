// invoices module - types and zod schemas (E21-16). Enums come from Prisma.

import type { InvoiceStatus } from "@prisma/client";
import { z } from "zod";

import { parseMajorAmount } from "@/lib/money";

import {
  DESCRIPTION_MAX,
  LINES_MAX,
  parseTaxRate,
  type InvoiceState,
  type InvoiceTotals,
} from "./service";

export const NOTES_MAX = 1000;
export const PAGE_SIZE = 25;

const optionalId = z
  .string()
  .max(60)
  .nullable()
  .optional()
  .transform((v) => v?.trim() || null);

const day = (message: string) =>
  z
    .string({ error: message })
    .regex(/^\d{4}-\d{2}-\d{2}$/, message)
    .transform((v) => new Date(`${v}T00:00:00.000Z`))
    .refine((d) => !Number.isNaN(d.getTime()), message);

const taxRate = z
  .unknown()
  .transform((v) => parseTaxRate(v))
  .refine((v): v is number => v !== null, "Enter a tax rate from 0 to 100, like 16.");

const notes = z
  .string()
  .max(NOTES_MAX, `Keep the notes under ${NOTES_MAX} characters.`)
  .nullable()
  .optional()
  .transform((v) => v?.trim() || null);

/** A line as typed: the unit price in the main unit. Stored in minor units by the write. */
const line = z.object({
  description: z
    .string({ error: "Describe the item." })
    .trim()
    .min(1, "Describe the item.")
    .max(DESCRIPTION_MAX, `Keep it under ${DESCRIPTION_MAX} characters.`),
  quantity: z.coerce
    .number({ error: "Enter a quantity." })
    .int("Enter a whole quantity.")
    .min(1, "Enter 1 or more.")
    .max(100_000, "That quantity is too large."),
  unitPrice: z
    .unknown()
    .transform((v) => parseMajorAmount(v))
    .refine((n) => Number.isFinite(n), "Enter a price, like 250."),
});

const lines = z
  .array(line)
  .min(1, "Add at least one line.")
  .max(LINES_MAX, `Up to ${LINES_MAX} lines.`);

/**
 * A new invoice: from an accepted quote, from a signed contract (their lines are copied), or by
 * hand for an account with its own lines.
 */
export const invoiceCreateSchema = z
  .object({
    quoteId: optionalId,
    contractId: optionalId,
    accountId: optionalId,
    dueDate: day("Pick the date it is due."),
    taxRate,
    notes,
    lines: lines.optional(),
  })
  .refine((v) => [v.quoteId, v.contractId, v.accountId].filter(Boolean).length === 1, {
    message: "Pick one: a quote, a contract or who it is for.",
    path: ["accountId"],
  })
  .refine((v) => !v.accountId || (v.lines && v.lines.length > 0), {
    message: "Add at least one line.",
    path: ["lines"],
  });

/** A change to a draft: everything but who it is for and what it came from. */
export const invoiceChangeSchema = z.object({
  dueDate: day("Pick the date it is due."),
  taxRate,
  notes,
  lines,
});

export const invoiceIdSchema = z.string().trim().min(1).max(60);

// ---------- Views ----------

export type InvoiceLineView = {
  id: string;
  description: string;
  quantity: number;
  unitPrice: number;
  amount: number;
};

export type InvoiceRow = {
  id: string;
  number: string;
  account: { id: string; name: string };
  status: InvoiceStatus;
  state: InvoiceState;
  issueDate: Date;
  dueDate: Date;
  daysOverdue: number;
  currency: string;
  subtotal: number;
  tax: number;
  total: number;
  amountPaid: number;
  /** "Quote Q-12" or the contract's title, when it came from one. */
  source: string | null;
};

export type InvoiceDetail = InvoiceRow & {
  taxRateBps: number;
  notes: string | null;
  sentAt: Date | null;
  paidAt: Date | null;
  lines: InvoiceLineView[];
  payments: {
    id: string;
    amount: number;
    method: string;
    status: string;
    paidAt: Date | null;
    createdAt: Date;
    receiptNumber: string | null;
  }[];
  canEdit: boolean;
};

export type InvoiceFilter = "all" | "draft" | "unpaid" | "overdue" | "paid";
export const INVOICE_FILTERS: readonly InvoiceFilter[] = [
  "all",
  "draft",
  "unpaid",
  "overdue",
  "paid",
];
export const INVOICE_FILTER_LABEL: Record<InvoiceFilter, string> = {
  all: "All",
  draft: "Drafts",
  unpaid: "Unpaid",
  overdue: "Overdue",
  paid: "Paid",
};

export type InvoicesParams = { q: string; filter: InvoiceFilter; page: number };

/** The sent invoice due soonest that still owes, shown when the month is quiet. */
export type NextInvoiceDue = {
  id: string;
  number: string;
  account: string;
  owing: number;
  dueDate: Date;
};

export type InvoicesView = {
  currency: string;
  totals: InvoiceTotals;
  next: NextInvoiceDue | null;
  rows: InvoiceRow[];
  q: string;
  filter: InvoiceFilter;
  page: number;
  pages: number;
  total: number;
  grandTotal: number;
  canAdd: boolean;
};

/** What a new invoice can be raised from. */
export type InvoiceSources = {
  quotes: { id: string; label: string; account: string; total: number }[];
  contracts: { id: string; label: string; account: string; total: number }[];
};
