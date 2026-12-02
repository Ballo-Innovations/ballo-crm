// pipeline module - lead intake (E9-09). Every channel that can bring in a lead (website form,
// email, SMS, API) hands its item to `ingestLead` in handler.ts, which applies one set of rules.

import { LeadChannel, Sector } from "@prisma/client";
import { z } from "zod";

import { normalizePhone } from "@/modules/accounts/phone";

/** What a channel received, before any rule runs. Every field but `channel` is optional. */
export type IntakeItem = {
  channel: LeadChannel;
  /** The sender's id for this item (message id, provider event id): a retry is not a new lead. */
  channelRef?: string | null;
  /** An email `From` header ("Name <a@b.zm>"), when the channel has one. */
  from?: string | null;
  company?: string | null;
  contactName?: string | null;
  email?: string | null;
  phone?: string | null;
  /** What the person wrote. Kept on the lead's notes. */
  message?: string | null;
  sector?: Sector | null;
  /** The rep's own note on where the lead came from (the existing `source` field). */
  source?: string | null;
  /** What the channel sent, kept on the lead for the record. */
  raw?: unknown;
};

/** The lead fields the rules produce from an item. */
export type LeadDraft = {
  company: string;
  contactName: string;
  email: string | null;
  phone: string | null;
  sector: Sector | null;
  notes: string;
};

export type DraftResult = { ok: true; draft: LeadDraft } | { ok: false; reason: "NO_CONTACT" };

/** What happened to an item. */
export type IntakeOutcome =
  | { kind: "CREATED"; leadId: string }
  /** The same item (channel + reference) arrived before. */
  | { kind: "DUPLICATE"; leadId: string }
  /** Added to the open lead from the same email or phone. */
  | { kind: "MERGED"; leadId: string }
  /** The sender is already a contact: logged on their account as an engagement event. */
  | { kind: "EXISTING_CONTACT"; accountId: string; contactId: string; eventId: string }
  | { kind: "REJECTED"; reason: "NO_CONTACT" };

export const CHANNEL_LABEL: Record<LeadChannel, string> = {
  MANUAL: "Added by hand",
  WEB_FORM: "Website form",
  EMAIL: "Email",
  SMS: "SMS",
  API: "API",
  WHATSAPP: "WhatsApp",
  FACEBOOK: "Facebook",
  INSTAGRAM: "Instagram",
  LINKEDIN: "LinkedIn",
  X: "X",
  TIKTOK: "TikTok",
  ADS: "Ad form",
  CHAT: "Website chat",
  PHONE: "Phone call",
  EVENT: "Event",
  REFERRAL: "Referral",
  IMPORT: "Import",
  CALENDAR: "Calendar",
  TENDER: "Tender",
  WEB: "Web",
  NEWS: "News",
  REGISTRY: "Registry",
  SIGNAL: "Signal",
};

/** Channels shown as "came in on its own" in the leads list: every one but MANUAL. */
export const AUTOMATIC_CHANNELS: readonly LeadChannel[] = Object.values(LeadChannel).filter(
  (c) => c !== LeadChannel.MANUAL,
);

const blankToUndefined = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);

const optionalText = (max: number, message: string) =>
  z.preprocess(blankToUndefined, z.string().trim().max(max, message).optional());

/**
 * The public website form (`/enquiry`). `website` is a honeypot: people never see it, so a
 * filled one means a bot.
 */
export const enquirySchema = z.object({
  // Same order as the form, so the first error focused is the first field on screen.
  contactName: z
    .string()
    .trim()
    .min(1, "Enter your name.")
    .max(120, "Keep it under 120 characters."),
  company: z
    .string()
    .trim()
    .min(1, "Enter your company name.")
    .max(120, "Keep it under 120 characters."),
  email: z.string().trim().email("Enter a valid email address.").max(320),
  phone: z.preprocess(
    blankToUndefined,
    z
      .string()
      .optional()
      .refine((v) => v === undefined || normalizePhone(v) !== null, "Enter a valid phone number."),
  ),
  message: optionalText(1500, "Keep your message under 1,500 characters."),
  website: z.string().optional(),
});
export type EnquiryInput = z.output<typeof enquirySchema>;

export type EnquiryResult =
  { ok: true } | { ok: false; code: string; message: string; fields?: Record<string, string> };

/** POST /api/v1/leads: a website backend or another system sending a lead with an API key. */
export const apiLeadSchema = z
  .object({
    channel: z.enum([LeadChannel.API, LeadChannel.WEB_FORM]).default(LeadChannel.API),
    company: optionalText(120, "Keep the company under 120 characters."),
    contactName: optionalText(120, "Keep the name under 120 characters."),
    email: z.preprocess(
      blankToUndefined,
      z.string().trim().email("Enter a valid email.").optional(),
    ),
    phone: z.preprocess(
      blankToUndefined,
      z
        .string()
        .optional()
        .refine((v) => v === undefined || normalizePhone(v) !== null, "Enter a valid phone."),
    ),
    sector: z.preprocess(blankToUndefined, z.enum(Sector).optional()),
    message: optionalText(1500, "Keep the message under 1,500 characters."),
    source: optionalText(80, "Keep the source short."),
    /** The caller's own id for this lead; sending it again does not make a second lead. */
    externalId: optionalText(200, "Keep the id under 200 characters."),
  })
  .refine((v) => v.email !== undefined || v.phone !== undefined, {
    message: "Send an email or a phone number.",
    path: ["email"],
  });
export type ApiLeadInput = z.output<typeof apiLeadSchema>;
