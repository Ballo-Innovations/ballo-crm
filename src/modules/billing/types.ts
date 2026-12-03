// billing module - paying for a plan (E12-10).
//
// Types and zod schemas. Enums come from Prisma.

import {
  Plan,
  type PaymentKind,
  type PaymentStatus,
  type OrganisationStatus,
} from "@prisma/client";
import { z } from "zod";

import {
  NETWORK_LABEL,
  PAYABLE_PLANS,
  normaliseMsisdn,
  type BillingStanding,
  type MobileNetwork,
  type Quote,
  type Refusal,
} from "./service";

const PHONE_MESSAGE = "Enter a Zambian mobile money number, like 097 123 4567.";

/** Starting a payment: the plan and the number that approves it. */
export const startPaymentSchema = z.object({
  plan: z.enum(PAYABLE_PLANS, { error: "Choose Starter or Growth." }),
  phone: z.string({ error: PHONE_MESSAGE }).transform((value, ctx) => {
    const msisdn = normaliseMsisdn(value);
    if (!msisdn) {
      ctx.addIssue({ code: "custom", message: PHONE_MESSAGE });
      return z.NEVER;
    }
    return msisdn;
  }),
});

export const changePlanSchema = z.object({
  plan: z.enum(Plan, { error: "Choose a plan." }),
});

export const paymentIdSchema = z
  .string({ error: "That payment isn't available." })
  .trim()
  .regex(/^[\w-]{1,40}$/, "That payment isn't available.");

export const METHOD_LABEL: Record<string, string> = { MOBILE_MONEY: "Mobile money" };

/** "Airtel Money ****567", or "Mobile money" when the network is not known. */
export function methodLabel(row: {
  method: string;
  network: string | null;
  accountMasked: string;
}) {
  const network = row.network ? NETWORK_LABEL[row.network as MobileNetwork] : undefined;
  const last = row.accountMasked.replace(/\*/g, "");
  return `${network ?? METHOD_LABEL[row.method] ?? row.method} ending ${last}`;
}

export const STATUS_LABEL: Record<PaymentStatus, string> = {
  PENDING: "Waiting for approval",
  PAID: "Paid",
  FAILED: "Failed",
  ABANDONED: "Not approved",
};

export const KIND_LABEL: Record<PaymentKind, string> = {
  NEW: "Plan",
  RENEWAL: "Renewal",
  UPGRADE: "Upgrade",
};

/** One payment as the Billing tab lists it: an invoice and receipt once PAID. */
export type PaymentRow = {
  id: string;
  reference: string;
  invoiceNumber: string | null;
  kind: PaymentKind;
  plan: Plan;
  seats: number;
  pricePerSeat: number;
  credit: number;
  amount: number;
  currency: string;
  method: string;
  network: string | null;
  accountMasked: string;
  periodStart: Date;
  periodEnd: Date;
  status: PaymentStatus;
  failureReason: string | null;
  createdAt: Date;
  confirmedAt: Date | null;
};

/** Everything the Billing tab shows. ADMINs only. */
export type BillingView = {
  name: string;
  plan: Plan;
  status: OrganisationStatus;
  standing: BillingStanding;
  trialEndsAt: Date | null;
  paidUntil: Date | null;
  /** When an ACTIVE organisation becomes read-only if it does not renew. */
  readOnlyFrom: Date | null;
  nextPlan: Plan | null;
  activeMembers: number;
  /** What paying for each plan now would be, or why it cannot be paid for. */
  quotes: Record<(typeof PAYABLE_PLANS)[number], Quote | Refusal>;
  /** A payment still waiting for the payer, if any. */
  pending: PaymentRow | null;
  payments: PaymentRow[];
};

/** What starting or checking a payment tells the screen. */
export type PaymentOutcome = {
  id: string;
  status: PaymentStatus;
  message: string | null;
};
