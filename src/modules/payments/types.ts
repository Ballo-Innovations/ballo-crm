// payments module - types and zod schemas (E21-15). Enums come from Prisma.

import type { PaymentStatus } from "@prisma/client";
import { PledgeFrequency, PledgeStatus } from "@prisma/client";
import { z } from "zod";

import { parseMajorAmount } from "@/lib/money";
import { normaliseMsisdn } from "@/modules/billing/service";

import { MANUAL_METHODS, type DueState, type PaymentTotals } from "./service";

export const PURPOSE_MAX = 80;
export const PAGE_SIZE = 25;

const id = (what: string) =>
  z
    .string({ error: `Pick ${what}.` })
    .trim()
    .min(1, `Pick ${what}.`)
    .max(60);

const optionalId = z
  .string()
  .max(60)
  .nullable()
  .optional()
  .transform((v) => v?.trim() || null);

const purpose = z
  .string({ error: "Say what it is for." })
  .trim()
  .min(1, "Say what it is for.")
  .max(PURPOSE_MAX, `Keep it under ${PURPOSE_MAX} characters.`);

/** An amount as typed, in the main unit: more than zero. Stored in minor units by the write. */
const amount = z
  .unknown()
  .transform((v) => parseMajorAmount(v))
  .refine((n) => Number.isFinite(n) && n > 0, "Enter an amount above zero, like 250.");

/** A mobile money number, or nothing. Comes out as 260XXXXXXXXX. */
const phone = z
  .string()
  .nullable()
  .optional()
  .transform((v) => v?.trim() || null)
  .refine((v) => v === null || normaliseMsisdn(v) !== null, {
    message: "Enter an MTN, Airtel or Zamtel number, like 0971234567.",
  })
  .transform((v) => (v ? normaliseMsisdn(v) : null));

const day = (message: string) =>
  z
    .string({ error: message })
    .regex(/^\d{4}-\d{2}-\d{2}$/, message)
    .transform((v) => new Date(`${v}T00:00:00.000Z`))
    .refine((d) => !Number.isNaN(d.getTime()), message);

export const pledgeInputSchema = z.object({
  accountId: id("who it is from"),
  contactId: optionalId,
  purpose,
  amount,
  frequency: z.enum(PledgeFrequency, { error: "Pick how often." }),
  startDate: day("Pick the date the first payment is due."),
  phone,
});
export type PledgeInput = z.output<typeof pledgeInputSchema>;

/** A change to a pledge: who it is from never changes. */
export const pledgeChangeSchema = z.object({
  purpose,
  amount,
  frequency: z.enum(PledgeFrequency, { error: "Pick how often." }),
  nextDueAt: day("Pick the date the next payment is due.").nullable().optional(),
  phone,
});

export const pledgeStatusSchema = z.enum(PledgeStatus, { error: "Pick a status." });

/**
 * A request to collect by mobile money: against a pledge (its amount and purpose unless
 * others are given) or an invoice, or on its own for an account.
 */
export const collectSchema = z
  .object({
    pledgeId: optionalId,
    invoiceId: optionalId,
    accountId: optionalId,
    purpose: purpose.optional(),
    amount: amount.optional(),
    phone,
  })
  .refine((v) => v.pledgeId || v.invoiceId || v.accountId, {
    message: "Pick who the payment is from.",
    path: ["accountId"],
  })
  .refine((v) => v.pledgeId || v.invoiceId || (v.purpose && v.amount !== undefined), {
    message: "Say what it is for and how much.",
    path: ["purpose"],
  });

/** A payment received another way (cash, bank), recorded by hand: paid at once. */
export const recordPaymentSchema = z
  .object({
    pledgeId: optionalId,
    invoiceId: optionalId,
    accountId: optionalId,
    purpose: purpose.optional(),
    amount: amount.optional(),
    method: z.enum(MANUAL_METHODS, { error: "Pick how it was paid." }),
    paidOn: day("Pick the date it was paid."),
  })
  .refine((v) => v.pledgeId || v.invoiceId || v.accountId, {
    message: "Pick who the payment is from.",
    path: ["accountId"],
  })
  .refine((v) => v.pledgeId || v.invoiceId || (v.purpose && v.amount !== undefined), {
    message: "Say what it is for and how much.",
    path: ["purpose"],
  });

export const paymentIdSchema = z.string().trim().min(1).max(60);

// ---------- Views ----------

export type PartyRef = { id: string; name: string };

export type PledgeRow = {
  id: string;
  account: PartyRef;
  contact: PartyRef | null;
  purpose: string;
  amount: number;
  frequency: PledgeFrequency;
  startDate: Date;
  nextDueAt: Date | null;
  phoneMasked: string | null;
  hasPhone: boolean;
  status: PledgeStatus;
  due: DueState;
  /** Paid against it so far, and how many payments that was. */
  paid: number;
  payments: number;
  canEdit: boolean;
};

export type PaymentRow = {
  id: string;
  account: PartyRef;
  purpose: string;
  amount: number;
  currency: string;
  method: string;
  status: PaymentStatus;
  failureReason: string | null;
  receiptNumber: string | null;
  reference: string;
  accountMasked: string | null;
  pledgeId: string | null;
  invoiceId: string | null;
  createdAt: Date;
  paidAt: Date | null;
};

export type PaymentsTab = "pledges" | "payments";

export type PaymentsParams = {
  tab: PaymentsTab;
  q: string;
  page: number;
  /** One account's statement. */
  account: string | null;
};

/** The next payment still to fall due, shown when the month is quiet. */
export type NextCollection = {
  id: string;
  purpose: string;
  account: string;
  amount: number;
  dueAt: Date;
};

export type PaymentsView = {
  currency: string;
  /** Whether mobile money can be requested in this currency. */
  mobileMoney: boolean;
  totals: PaymentTotals;
  next: NextCollection | null;
  tab: PaymentsTab;
  q: string;
  page: number;
  pages: number;
  total: number;
  /** Set when the lists are one account's statement. */
  statement: { account: PartyRef; paid: number; pending: number } | null;
  pledges: PledgeRow[];
  payments: PaymentRow[];
  canAdd: boolean;
};

export type PledgeDetail = PledgeRow & { history: PaymentRow[] };

/** What a request or a status check answers. */
export type CollectionOutcome = {
  id: string;
  status: PaymentStatus;
  message: string | null;
  receiptNumber: string | null;
};
