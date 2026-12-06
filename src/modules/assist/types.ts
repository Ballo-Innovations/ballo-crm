// assist module - smart forms (E5-10 to E5-14): defaults, suggestions, duplicate checks,
// Fill with Brutus and the notes shown before saving. Nothing here saves a record.

import { z } from "zod";

/** The forms that get help. Contacts come later. */
export const ASSIST_FORMS = ["deal", "lead"] as const;
export type AssistForm = (typeof ASSIST_FORMS)[number];

/** A value range of similar deals, in the main unit of the organisation's currency (it fills the amount field). */
export type AmountRange = { low: number; typical: number; high: number; count: number };

export type ProductSuggestion = { code: string; name: string };

/** A record that looks like the one being entered, with where to open it. */
export type DuplicateHint = { id: string; label: string; detail: string; href: string };

export type DealHints = {
  /** YYYY-MM-DD: today plus the typical won-deal cycle. */
  closeDate: string;
  /** Where the close date came from, shown under the field. */
  closeDateReason: string;
  amount: AmountRange | null;
  products: ProductSuggestion[];
  /** Open deals on the account, by name, for the duplicate check. */
  openDeals: { id: string; name: string; stage: string }[];
  /** Null when no account is picked. */
  contactCount: number | null;
};

export type LeadHints = { duplicates: DuplicateHint[] };

/** The deal form's fields, as the form holds them (text). */
export type DealFields = {
  accountId?: string;
  name?: string;
  amount?: string;
  closeDate?: string;
  productCodes?: string;
};

/** The lead form's fields, as the form holds them (text). */
export type LeadFields = {
  company?: string;
  contactName?: string;
  email?: string;
  phone?: string;
  source?: string;
  sector?: string;
  notes?: string;
};

export type FormFields = DealFields | LeadFields;

export const DEAL_FIELDS = ["accountId", "name", "amount", "closeDate", "productCodes"] as const;
export const LEAD_FIELDS = [
  "company",
  "contactName",
  "email",
  "phone",
  "source",
  "sector",
  "notes",
] as const;

/** What Fill with Brutus returns: values for the form, and who found them. */
export type FillResult = {
  values: Record<string, string>;
  /** "brutus" when Brutus found at least one value; "rules" otherwise. */
  source: "brutus" | "rules";
};

/** A note shown before saving (E5-14). Never blocks. */
export type FormCheck = { key: string; text: string; href?: string };

export const MAX_FILL_TEXT = 4000;

/**
 * Every form an AI input view can fill (design system, "AI input modes on forms"): the smart
 * forms above plus the forms that only get Fill. Values come back as the form's text fields.
 */
export const FILLABLE_FORMS = [
  ...ASSIST_FORMS,
  "account",
  "contact",
  "engagement",
  "quote",
  "invite",
] as const;
export type FillableForm = (typeof FILLABLE_FORMS)[number];

export const ACCOUNT_FIELDS = ["name", "website", "city", "employees", "sites"] as const;
export const CONTACT_FIELDS = [
  "firstName",
  "lastName",
  "title",
  "email",
  "phone",
  "influence",
  "stance",
] as const;
export const ENGAGEMENT_FIELDS = [
  "type",
  "accountId",
  "contactId",
  "opportunityId",
  "title",
  "date",
  "productCode",
  "body",
] as const;
export const QUOTE_FIELDS = ["lines", "validUntil", "notes"] as const;

/** One quote line as Fill returns it, JSON in the `lines` value. discountPct is a percentage the form turns into an amount. */
export type QuoteLineFill = {
  productCode: string;
  quantity: string;
  termMonths: string;
  discountPct?: string;
};
export const INVITE_FIELDS = ["name", "email", "role", "teamId"] as const;

export const fillInputSchema = z.object({
  form: z.enum(FILLABLE_FORMS),
  /** Ids that narrow the reading, for example the account a quote or engagement is for. */
  context: z.record(z.string().max(40), z.string().max(200)).optional(),
  text: z
    .string()
    .trim()
    .min(3, "Paste some text to fill from.")
    .max(MAX_FILL_TEXT, `Keep it under ${MAX_FILL_TEXT} characters.`),
});
export type FillInput = z.input<typeof fillInputSchema>;

export const leadHintsInputSchema = z.object({
  company: z.string().trim().max(200).default(""),
  email: z.string().trim().max(200).default(""),
});
