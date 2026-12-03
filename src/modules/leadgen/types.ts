// leadgen module - the lead engine (E13, docs/01-product/05-lead-engine-spec.md).
// Owner: Dev A | Types, tables and zod schemas. Enums come from Prisma.

import {
  IdentityKind,
  type Grade,
  type LeadChannel,
  type LeadKind,
  type LeadStatus,
  type MessageDirection,
} from "@prisma/client";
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

/** The `{key}` of /admin/lead-sources/{key}/... (E13-04). */
export const sourceKeySchema = z.object({
  key: z
    .string({ error: "Name the source." })
    .trim()
    .min(1, "Name the source.")
    .max(60, "There is no source with this key."),
});

// ---------- The review queue on /leads (E13-08) ----------

/** The short list a reviewer picks a rejection reason from (E13-44 counts the top ones). */
export const REJECT_REASONS = [
  "Not a fit for what we sell",
  "Already a customer",
  "Duplicate of another lead",
  "Not a real enquiry",
  "Outside the area we serve",
  "Too small",
] as const;

/** How sure the source was, in three bands a reviewer filters by (spec section 4). */
export const CONFIDENCE_BANDS = ["HIGH", "MEDIUM", "LOW"] as const;
export type ConfidenceBand = (typeof CONFIDENCE_BANDS)[number];
export const CONFIDENCE_BAND_LABEL: Record<ConfidenceBand, string> = {
  HIGH: "High (70 and over)",
  MEDIUM: "Medium (40 to 69)",
  LOW: "Low (under 40)",
};

/** The queue's two lists: waiting for review, and turned down. */
export const REVIEW_VIEWS = ["suggested", "rejected"] as const;
export type ReviewView = (typeof REVIEW_VIEWS)[number];

export const REVIEW_PAGE_SIZE = 25;

export type ReviewListParams = {
  view: ReviewView;
  q: string;
  source: string[];
  kind: LeadKind[];
  channel: LeadChannel[];
  confidence: ConfidenceBand[];
  page: number;
  pageSize: number;
};

/** One row of the queue. */
export type ReviewRow = {
  id: string;
  company: string;
  contactName: string;
  sourceKey: string | null;
  /** The source's name from the registry, or its key when unknown. */
  sourceLabel: string | null;
  channel: LeadChannel;
  kind: LeadKind;
  confidence: number | null;
  fitScore: number | null;
  grade: Grade | null;
  /** The first evidence quote (spec section 5). */
  quote: string | null;
  ownerId: string | null;
  owner: string | null;
  createdAt: Date;
  rejectedReason: string | null;
  reviewedAt: Date | null;
};

export type ReviewListResult = {
  rows: ReviewRow[];
  total: number;
  /** Everything in this view the user may review, before filters. */
  grandTotal: number;
  page: number;
  pageCount: number;
  /** The sources that have leads in this view, for the source filter. */
  sources: { key: string; label: string }[];
};

/** A field an enricher filled, with where it came from (spec section 9). */
export type EnrichedField = {
  field: string;
  value: string;
  url: string | null;
  quote: string | null;
  at: string | null;
};

/** The drawer of a queued lead. */
export type ReviewDetail = ReviewRow & {
  email: string | null;
  phone: string | null;
  notes: string | null;
  campaign: string | null;
  status: LeadStatus;
};

/** An open lead a suggestion can be merged into. */
export type MergeTarget = { id: string; company: string; contactName: string; status: LeadStatus };

const ids = z
  .array(z.string().trim().min(1).max(40), { error: "Pick the leads." })
  .min(1, "Pick at least one lead.")
  .max(100, "Review at most 100 leads at a time.");

export const bulkReviewSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("accept"), ids }),
  z.object({ action: z.literal("reject"), ids, reason }),
]);

export type BulkReviewResult = {
  done: string[];
  failed: { id: string; message: string }[];
};
