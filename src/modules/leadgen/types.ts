// leadgen module - the lead engine (E13, docs/01-product/05-lead-engine-spec.md).
// Owner: Dev A | Types, tables and zod schemas. Enums come from Prisma.

import { IdentityKind, type MessageDirection } from "@prisma/client";
import { z } from "zod";

/** A threshold when the organisation has no LeadSource row for the source (spec section 4). */
export const DEFAULT_THRESHOLD = 70;
/** A second signal about the same company and kind within this many days joins the first. */
export const SIGNAL_MERGE_DAYS = 30;
/** Spec section 5: at most 20 evidence rows per lead, each quote at most 500 characters. */
export const EVIDENCE_MAX = 20;
export const SNIPPET_MAX = 500;
/** A stored message body is capped, so a long email cannot bloat the table. */
export const MESSAGE_BODY_MAX = 5000;

/**
 * Sources whose leads are always Suggested, whatever their confidence: the "Review-first" column
 * of section 3 of the lead engine spec. Keys not listed are not review-first.
 * E13-04 moves this into the source registry (each LeadSourceDefinition's `reviewFirst`); until
 * then this table is the one place it is read from.
 */
export const REVIEW_FIRST: Readonly<Record<string, boolean>> = {
  "web-form": false,
  email: false,
  sms: false,
  api: false,
  renewals: false,
  expansion: false,
  winback: true,
  engagement: false,
  referral: false,
  events: false,
  "csv-import": true,
  "chat-widget": false,
  whatsapp: false,
  "facebook-messenger": false,
  "instagram-dm": false,
  "meta-lead-ads": false,
  "meta-comments": true,
  "linkedin-lead-forms": false,
  "linkedin-companies": true,
  telephony: false,
  calendar: true,
  mailbox: true,
  x: true,
  "tiktok-leads": false,
  "google-ads-leads": false,
  tenders: true,
  prospecting: true,
  lookalikes: true,
  news: true,
  regulator: true,
  registry: true,
  directories: true,
  "job-postings": true,
  "watched-pages": true,
  intent: true,
};

/** One piece of evidence a source found (spec section 5). */
export type EvidenceInput = {
  url?: string | null;
  title?: string | null;
  /** Quoted word for word from the page; cut to SNIPPET_MAX. */
  snippet: string;
  /** PAGE, NOTICE, ARTICLE, POST, MESSAGE, CONTRACT, SUBSCRIPTION, EVENT, RECOMMENDATION. */
  kind: string;
  capturedAt?: Date | null;
};

/** One message of the conversation the item carries. */
export type MessageInput = {
  direction: MessageDirection;
  body: string;
  /** The provider's message id; a retry with the same id is not stored twice. */
  externalId?: string | null;
  sentAt?: Date | null;
};

/** A person's id on one channel (their WhatsApp number, Messenger id, X handle...). */
export type IdentityInput = { kind: IdentityKind; value: string };

/** Two open leads that look like the same person; shown on both, never merged silently. */
export type MergeSuggestion = {
  leadId: string;
  reason: "SAME_NAME_AND_COMPANY" | "ID_IN_MESSAGE";
};

export type LeadIdentityRow = { id: string; kind: IdentityKind; value: string };

const reason = z
  .string({ error: "Say why the lead is turned down." })
  .trim()
  .min(1, "Say why the lead is turned down.")
  .max(300, "Keep the reason under 300 characters.");

export const rejectLeadSchema = z.object({ reason });
export const mergeLeadSchema = z.object({
  intoLeadId: z
    .string({ error: "Pick the lead to merge into." })
    .trim()
    .min(1, "Pick the lead to merge into.")
    .max(40),
});
export const identitySchema = z.object({
  kind: z.enum(IdentityKind, { error: "Pick the kind of id." }),
  value: z
    .string({ error: "Enter the id." })
    .trim()
    .min(1, "Enter the id.")
    .max(200, "Keep the id under 200 characters."),
});

/** One value an enricher found, with where it came from (spec section 6 and 9: provenance). */
export type EnrichedValue = {
  value: unknown;
  url?: string | null;
  quote?: string | null;
  /** ISO time it was found. */
  at: string;
};

/** Lead.enrichment: field name -> where its value came from. */
export type Enrichment = Record<string, EnrichedValue>;

/** The enrichment key that holds look-alike leads (a merge is only ever suggested). */
export const MERGE_SUGGESTIONS_KEY = "mergeSuggestions";
