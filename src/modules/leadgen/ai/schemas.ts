// leadgen AI - what each reader asks Brutus for (E13-06). The schemas go to `extractStructured`
// and `classifyText` (src/lib/llm.ts); the enrichers and triage (E13-28, E13-29, E13-32) use
// them, and the labelled example sets in ../ai-fixtures/ are scored against them.
//
// Every value is read as written in the text, so `acceptExtraction` can find it there: a date
// stays "15 December 2026", an amount stays kwacha as printed. Callers parse them after.

import { LeadTriage } from "@prisma/client";
import { z } from "zod";

import { DEFAULT_SECTOR_KEYS } from "../../sectors/types";

// The standard sector keys (E12-15): a closed list Brutus can pick from. Whether an
// organisation uses the one picked is checked where a lead is written.
const SECTOR_KEYS = DEFAULT_SECTOR_KEYS as [string, ...string[]];

export const COMPANY_PROFILE_KIND = "company-profile";
export const TENDER_DOCUMENT_KIND = "tender-document";
export const TRIAGE_KIND = "triage";

const text = (description: string) => z.string().min(1).describe(description).optional();
const amount = (description: string) => z.number().nonnegative().describe(description).optional();

/** E13-29: a company profile from its own website. */
export const companyProfileSchema = z.object({
  companyName: text("The company's name as written on its own page"),
  sector: z.enum(SECTOR_KEYS).describe("The sector the company works in").optional(),
  town: text("The Zambian town or city of its office"),
  phone: text("Its public switchboard number as printed"),
  email: text("Its public business email address as printed"),
  services: text("What the company does, in the page's own words"),
});
export type CompanyProfile = z.infer<typeof companyProfileSchema>;
export const COMPANY_PROFILE_FIELDS = [
  "companyName",
  "sector",
  "town",
  "phone",
  "email",
  "services",
] as const;

/** E13-32: a tender document or notice. */
export const tenderDocumentSchema = z.object({
  buyer: text("The procuring entity"),
  reference: text("The tender or bid reference number"),
  title: text("What is being procured"),
  closingDate: text("The closing date as written"),
  estimatedValue: amount("The estimated value or budget, in the document's currency units"),
  currency: z.enum(["ZMW", "USD"]).describe("The currency of the amounts").optional(),
  bidSecurity: amount("The bid security amount"),
  clarificationEmail: text("The email address for clarifications"),
});
export type TenderDocument = z.infer<typeof tenderDocumentSchema>;
export const TENDER_DOCUMENT_FIELDS = [
  "buyer",
  "reference",
  "title",
  "closingDate",
  "estimatedValue",
  "currency",
  "bidSecurity",
  "clarificationEmail",
] as const;

/** E13-28: what an inbound message is. */
export const TRIAGE_LABELS: readonly LeadTriage[] = Object.values(LeadTriage);

export const ENQUIRY_KIND = "enquiry";

/** E13-28: what a sales enquiry names, each value only as written in the message. */
export const enquirySchema = z.object({
  company: text("The name of the sender's company or organisation"),
  town: text("The town or city the service is wanted in"),
  service: text("The product or service asked for, in the message's own words"),
});
export type Enquiry = z.infer<typeof enquirySchema>;

export const PROSPECT_KIND = "prospect";

/** E13-33: one company a public page says is changing in a way that may need what we sell. */
export const prospectSchema = z.object({
  companyName: text("The name of the company the page is about, as written"),
  happening: text("What the company is doing: opening, building, moving, hiring or buying"),
  town: text("The Zambian town or city where it is happening"),
  sector: z.enum(SECTOR_KEYS).describe("The sector the company works in").optional(),
  publishedDate: text("The date the page was published, as written"),
  contactName: text("A named person at the company the page gives as a contact or leader"),
  contactRole: text("That person's job title, as written"),
  contactEmail: text("That person's or the company's public email address, as printed"),
  contactPhone: text("That person's or the company's public phone number, as printed"),
});
export type ProspectExtraction = z.infer<typeof prospectSchema>;
