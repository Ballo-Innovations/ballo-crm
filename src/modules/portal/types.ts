// portal module - types and zod schemas (E21-17). Enums come from Prisma.

import type { ContractStatus, PaymentStatus, PledgeFrequency } from "@prisma/client";
import { z } from "zod";

import { normalizePhone } from "@/modules/accounts/phone";
import type { InvoiceState } from "@/modules/invoices/service";

import { NAME_MAX, PORTAL_DAYS, type LinkState } from "./service";

const optionalId = z
  .string()
  .max(60)
  .nullable()
  .optional()
  .transform((v) => v?.trim() || null);

export const createLinkSchema = z.object({
  accountId: z.string({ error: "Pick who the link is for." }).trim().min(1).max(60),
  contactId: optionalId,
  days: z.coerce
    .number({ error: "Pick how long the link lasts." })
    .refine((d) => (PORTAL_DAYS as readonly number[]).includes(d), "Pick how long the link lasts."),
});

export const linkIdSchema = z.string().trim().min(1).max(60);

const name = (what: string) =>
  z
    .string({ error: `Enter your ${what}.` })
    .trim()
    .min(1, `Enter your ${what}.`)
    .max(NAME_MAX, `Keep it under ${NAME_MAX} characters.`);

/** What a person may change about themselves through their link. */
export const detailsSchema = z.object({
  firstName: name("first name"),
  lastName: z
    .string()
    .trim()
    .max(NAME_MAX, `Keep it under ${NAME_MAX} characters.`)
    .optional()
    .transform((v) => v ?? ""),
  email: z
    .string()
    .trim()
    .max(200, "Keep it under 200 characters.")
    .optional()
    .transform((v) => (v ? v.toLowerCase() : null))
    .refine((v) => v === null || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), {
      message: "Enter an email address like name@example.com.",
    }),
  phone: z
    .string()
    .trim()
    .max(40)
    .optional()
    .transform((v) => v || null)
    .refine((v) => v === null || normalizePhone(v) !== null, {
      message: "Enter a phone number like 0977 123 456.",
    })
    .transform((v) => (v ? normalizePhone(v) : null)),
});

// ---------- Views ----------

/** A link as staff see it. The address itself is shown once, when it is made. */
export type PortalLinkRow = {
  id: string;
  contact: { id: string; name: string } | null;
  state: LinkState;
  expiresAt: Date;
  lastSeenAt: Date | null;
  createdAt: Date;
};

export type PortalLinksView = {
  links: PortalLinkRow[];
  /** The people on the account a link can be made for. */
  contacts: { id: string; name: string }[];
  canManage: boolean;
};

export type CreatedLink = { id: string; url: string; expiresAt: Date };

export type PortalView =
  | { state: "unavailable" }
  | {
      state: "open";
      organisationName: string;
      accountName: string;
      greeting: string;
      currency: string;
      timeZone: string;
      expiresAt: Date;
      /** The person the link is for; null when it is for the account as a whole. */
      contact: {
        firstName: string;
        lastName: string;
        email: string | null;
        phone: string | null;
      } | null;
      invoices: {
        id: string;
        number: string;
        state: InvoiceState;
        issueDate: Date;
        dueDate: Date;
        total: number;
        amountPaid: number;
      }[];
      payments: {
        id: string;
        date: Date;
        purpose: string;
        amount: number;
        status: PaymentStatus;
        receiptNumber: string | null;
      }[];
      pledges: {
        id: string;
        purpose: string;
        amount: number;
        frequency: PledgeFrequency;
        nextDueAt: Date | null;
      }[];
      contracts: {
        id: string;
        title: string;
        status: ContractStatus;
        /** Set when this person still has to sign it. */
        signPath: string | null;
      }[];
    };
