// pipeline module - lead intake (E9-09). Every channel that can bring in a lead (website form,
// email, SMS, API) hands its item to `ingestLead` in handler.ts, which applies one set of rules.

import { LeadChannel, type LeadKind, type LeadStatus } from "@prisma/client";
import { z } from "zod";

import { normalizePhone } from "@/modules/accounts/phone";
import { enquiryPhone, sectionOfGrade } from "@/modules/enquiry/service";
import { CALL_TIMES, REPLY_PATHS, type EnquiryReceipt } from "@/modules/enquiry/types";
import type {
  Enrichment,
  EvidenceInput,
  IdentityInput,
  MessageInput,
} from "@/modules/leadgen/types";
import { sectorKeySchema, type SectorKey } from "@/modules/sectors/types";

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
  /**
   * A line for the lead's notes that is not the person's own words (the website form's call
   * request and grade). Kept after the message; never stored as a message from them.
   */
  note?: string | null;
  /** When the first reply is due (Lead.slaDueAt): the website form sets it from the response time. */
  replyBy?: Date | null;
  sector?: SectorKey | null;
  /** The rep's own note on where the lead came from (the existing `source` field). */
  source?: string | null;
  /** What the channel sent, kept on the lead for the record. */
  raw?: unknown;

  // Lead engine (E13-03, docs/01-product/05-lead-engine-spec.md). All optional: an item from an
  // E9-09 channel leaves them out and is handled exactly as before.
  /** NEW_BUSINESS unless the source says renewal, expansion or win-back. */
  kind?: LeadKind | null;
  /** The source that produced it (`whatsapp`, `tenders`); E9-09 channels get theirs by default. */
  sourceKey?: string | null;
  /** The ad, form, event, webinar, partner or file it came from. */
  campaign?: string | null;
  /** 0 to 100 (spec section 4). Under the source's threshold the lead is Suggested. */
  confidence?: number | null;
  /** Why the lead exists: links and quotes (spec section 5). An item with evidence needs no
   * email or phone: the evidence is how to follow it up. */
  evidence?: readonly EvidenceInput[] | null;
  /** The existing account it is about, when the source knows it (renewal, expansion). */
  accountId?: string | null;
  contractId?: string | null;
  /** The conversation, when the channel has one; otherwise `message` is stored as one. */
  messages?: readonly MessageInput[] | null;
  /** The person's ids on other channels (WhatsApp number, Messenger id, X handle). */
  identities?: readonly IdentityInput[] | null;
  /** What the source already found about the company, each value with its page and quote
   * (E13-33). The enrichers only fill what it leaves empty. */
  enrichment?: Enrichment | null;
};

/** The lead fields the rules produce from an item. */
export type LeadDraft = {
  company: string;
  contactName: string;
  email: string | null;
  phone: string | null;
  sector: SectorKey | null;
  notes: string;
};

export type DraftResult = { ok: true; draft: LeadDraft } | { ok: false; reason: "NO_CONTACT" };

/** What happened to an item. */
export type IntakeOutcome =
  /** A new lead: NEW, or SUGGESTED for review, or REJECTED by triage (E13-03). */
  | { kind: "CREATED"; leadId: string; status?: LeadStatus }
  /** The same item (channel + reference) arrived before. */
  | { kind: "DUPLICATE"; leadId: string }
  /** Added to the open lead from the same email, phone or channel id, or to the lead about the
   * same company and kind from the last 30 days (E13-03). */
  | { kind: "MERGED"; leadId: string }
  /** The sender is already a contact: logged on their account as an engagement event. */
  | { kind: "EXISTING_CONTACT"; accountId: string; contactId: string; eventId: string }
  | { kind: "REJECTED"; reason: "NO_CONTACT" }
  /** On the organisation's do-not-contact list, or this item is their opt-out (E13-46): no lead,
   * no reply. The source registry counts it on the run (LeadSourceRun.suppressed). */
  | { kind: "SUPPRESSED"; reason: "DO_NOT_CONTACT" | "OPTED_OUT" };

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

/** The public form's messages, the same in the browser and on the server. */
export const ENQUIRY_MESSAGES = {
  name: "Enter your name.",
  nameLong: "Keep it under 120 characters.",
  email: "Enter your email, so we can reply.",
  emailBad: "Enter an email like name@company.co.zm.",
  phone: "Enter your phone number, so we can call you.",
  phoneBad: "Enter a phone number like 97 555 0142.",
  grade: "Pick a grade from the list.",
} as const;

const anEmail = z.email();

/** The person's name: the field every path asks for. */
const contactNameSchema = z.preprocess(
  (v) => (typeof v === "string" ? v : ""),
  z.string().trim().min(1, ENQUIRY_MESSAGES.name).max(120, ENQUIRY_MESSAGES.nameLong),
);

/** One of the choices, or the default when it is missing or unknown (older forms send none). */
const oneOf = <T extends readonly [string, ...string[]]>(values: T, fallback: T[number]) =>
  z.preprocess(
    (v) => (typeof v === "string" && (values as readonly string[]).includes(v) ? v : fallback),
    z.enum(values),
  );

/**
 * The public website form (`/enquiry`, page review option C): "Call me back" asks for a phone
 * number, a name and a time; "Email us" for a name and an email, with an optional company (a
 * school's grade instead) and message. A form that says neither is an email enquiry, as the
 * form was before. `website` is a honeypot: people never see it, so a filled one means a bot.
 */
export const enquirySchema = z
  .object({
    path: oneOf(REPLY_PATHS, "email"),
    contactName: contactNameSchema,
    phone: z.preprocess(blankToUndefined, z.string().trim().max(40).optional()),
    email: z.preprocess(blankToUndefined, z.string().trim().max(320).optional()),
    company: optionalText(120, ENQUIRY_MESSAGES.nameLong),
    grade: optionalText(40, ENQUIRY_MESSAGES.grade),
    message: optionalText(1500, "Keep your message under 1,500 characters."),
    when: oneOf(CALL_TIMES, "ASAP"),
    consent: z.preprocess((v) => v === true || v === "true" || v === "on", z.boolean()),
    website: z.string().optional(),
  })
  .superRefine((v, ctx) => {
    // Same order as the form, so the first message is the first field on screen.
    if (v.path === "call" && !v.phone)
      ctx.addIssue({ code: "custom", path: ["phone"], message: ENQUIRY_MESSAGES.phone });
    if (v.phone && !enquiryPhone(v.phone))
      ctx.addIssue({ code: "custom", path: ["phone"], message: ENQUIRY_MESSAGES.phoneBad });
    if (v.path === "email" && !v.email)
      ctx.addIssue({ code: "custom", path: ["email"], message: ENQUIRY_MESSAGES.email });
    if (v.email && !anEmail.safeParse(v.email).success)
      ctx.addIssue({ code: "custom", path: ["email"], message: ENQUIRY_MESSAGES.emailBad });
    if (v.grade && !sectionOfGrade(v.grade))
      ctx.addIssue({ code: "custom", path: ["grade"], message: ENQUIRY_MESSAGES.grade });
  });
export type EnquiryInput = z.output<typeof enquirySchema>;

/** "Change the number" from the confirmation: the call fields again. */
export const callChangeSchema = z
  .object({
    contactName: contactNameSchema,
    phone: z.preprocess(blankToUndefined, z.string().trim().max(40).optional()),
    when: oneOf(CALL_TIMES, "ASAP"),
  })
  .superRefine((v, ctx) => {
    if (!v.phone) ctx.addIssue({ code: "custom", path: ["phone"], message: ENQUIRY_MESSAGES.phone });
    else if (!enquiryPhone(v.phone))
      ctx.addIssue({ code: "custom", path: ["phone"], message: ENQUIRY_MESSAGES.phoneBad });
  });

/** The answer to a sent form: what to tell the visitor, or what went wrong. */
export type EnquiryResult =
  | { ok: true; receipt: EnquiryReceipt }
  | { ok: false; code: string; message: string; fields?: Record<string, string> };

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
    sector: z.preprocess(blankToUndefined, sectorKeySchema.optional()),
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
