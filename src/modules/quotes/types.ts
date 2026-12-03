// quotes module - forms and views (E15-04). Kwacha as typed; stored in ngwee.

import type { QuoteStatus } from "@prisma/client";
import { z } from "zod";

import type { AppliedRule, PricedProduct } from "@/modules/pricing/service";

import type { QuoteChannel } from "./service";

const whole = (message: string, min: number, max: number) =>
  z.coerce.number({ error: message }).int(message).min(min, message).max(max, message);

export const quoteLineSchema = z.object({
  productCode: z.string().trim().min(1, "Pick a product.").max(40),
  quantity: whole("Enter a whole number of units, 1 or more.", 1, 100_000),
  termMonths: whole("Enter a term of 1 to 120 months.", 1, 120),
  manualDiscount: z.coerce
    .number({ error: "Enter the discount in kwacha, like 500." })
    .min(0, "A discount cannot be negative.")
    .max(100_000_000, "That discount is too large.")
    .optional()
    .default(0)
    .transform((v) => Math.round(v * 100)),
});

const isoDay = /^\d{4}-\d{2}-\d{2}$/;

export const quoteInputSchema = (now: Date) =>
  z.object({
    lines: z
      .array(quoteLineSchema)
      .min(1, "Add at least one product.")
      .max(30, "Use up to 30 lines."),
    validUntil: z
      .string()
      .regex(isoDay, "Pick the last day the quote holds.")
      .transform((s) => new Date(`${s}T00:00:00.000Z`))
      .refine((d) => !Number.isNaN(d.getTime()), "Pick the last day the quote holds.")
      .refine(
        (d) => d.getTime() >= Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
        "The quote must hold until today or later.",
      ),
    notes: z
      .string()
      .trim()
      .max(2000, "Keep the notes under 2000 characters.")
      .optional()
      .default(""),
  });
export type QuoteInput = z.input<ReturnType<typeof quoteInputSchema>>;

export const sendQuoteSchema = z
  .object({
    channel: z.enum(["EMAIL", "SMS", "LINK"], { error: "Pick how to send it." }),
    contactId: z.string().trim().max(40).optional().default(""),
    subject: z.string().trim().max(200).optional().default(""),
    message: z
      .string()
      .trim()
      .max(2000, "Keep the message under 2000 characters.")
      .optional()
      .default(""),
  })
  .superRefine((v, ctx) => {
    if (v.channel === "LINK") return;
    if (!v.contactId)
      ctx.addIssue({ code: "custom", path: ["contactId"], message: "Pick who gets it." });
    if (!v.message)
      ctx.addIssue({ code: "custom", path: ["message"], message: "Write the message." });
    if (v.channel === "SMS" && v.message.length > 480) {
      ctx.addIssue({
        code: "custom",
        path: ["message"],
        message: "An SMS holds 480 characters at most.",
      });
    }
  });

export const decideQuoteSchema = z
  .object({
    token: z.string().trim().min(20).max(100),
    decision: z.enum(["ACCEPT", "DECLINE"]),
    name: z.string().trim().min(1, "Enter your name.").max(120),
    reason: z.string().trim().max(1000, "Keep it under 1000 characters.").optional().default(""),
  })
  .superRefine((v, ctx) => {
    if (v.decision === "DECLINE" && !v.reason) {
      ctx.addIssue({
        code: "custom",
        path: ["reason"],
        message: "Tell us why, so we can do better.",
      });
    }
  });

export type QuoteLineView = {
  id: string;
  productCode: string;
  description: string;
  quantity: number;
  termMonths: number;
  unitPrice: number;
  listTotal: number;
  ruleDiscount: number;
  manualDiscount: number;
  setupFee: number;
  total: number;
  applied: AppliedRule[];
};

export type QuoteView = {
  id: string;
  label: string;
  number: number;
  version: number;
  /** As of now: an open quote past its date shows as EXPIRED. */
  status: QuoteStatus;
  validUntil: string;
  notes: string;
  listTotal: number;
  discountTotal: number;
  setupTotal: number;
  total: number;
  sentAt: string | null;
  viewedAt: string | null;
  decidedAt: string | null;
  decidedByName: string | null;
  declineReason: string | null;
  createdAt: string;
  lines: QuoteLineView[];
  /** A newer version of the same number exists. */
  superseded: boolean;
};

export type QuoteContact = {
  id: string;
  name: string;
  firstName: string;
  email: string | null;
  phone: string | null;
};

export type QuotePanelData = {
  quotes: QuoteView[];
  products: PricedProduct[];
  contacts: QuoteContact[];
  canEdit: boolean;
  canContract: boolean;
  accountId: string;
  accountName: string;
  sellerName: string;
};

export type SendResult = {
  status: QuoteStatus;
  /** The public link; shown once, since only its hash is kept. */
  link: string;
  channel: QuoteChannel;
};

/** The buyer's page: the quote with nothing internal (no rule names beyond their labels). */
export type PublicQuoteView =
  | { state: "unavailable" }
  | {
      state: "open" | "accepted" | "declined";
      label: string;
      sellerName: string;
      accountName: string;
      issuedAt: string;
      validUntil: string;
      notes: string;
      listTotal: number;
      discountTotal: number;
      setupTotal: number;
      total: number;
      decidedByName: string | null;
      decidedAt: string | null;
      lines: QuoteLineView[];
    };
