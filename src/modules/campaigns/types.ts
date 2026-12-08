// campaigns module - input rules and shared types.

import { SendTimeMode, type CampaignStatus } from "@prisma/client";
import { z } from "zod";

import { BULK_MAX } from "@/modules/messages/types";
import { isMergeField } from "@/modules/templates/service";

import { CAMPAIGN_KEYS, type CampaignChannel, type CheckNote } from "./service";

const id = z.string().trim().min(1).max(64);
const text = (max: number) => z.string().trim().max(max).catch("").default("");

export const CAMPAIGN_CHANNELS = ["sms", "email", "whatsapp"] as const;
export const CAMPAIGN_AUDIENCES = ["contacts", "leads"] as const;
export const TONES = ["friendly", "formal", "short"] as const;
export type Tone = (typeof TONES)[number];
export const TONE_LABEL: Record<Tone, string> = {
  friendly: "Friendly",
  formal: "Formal",
  short: "Short",
};
export const LANGUAGES = ["en", "bem", "nya"] as const;
export type Language = (typeof LANGUAGES)[number];
export const LANGUAGE_LABEL: Record<Language, string> = {
  en: "English",
  bem: "Bemba",
  nya: "Nyanja",
};

/** Bodies longer than a channel allows are refused at send, per person, after personalising. */
export const CAMPAIGN_BODY_MAX: Record<CampaignChannel, number> = {
  sms: 480,
  email: 10_000,
  whatsapp: 1000,
};

const message = z.object({ subject: text(200), body: z.string().trim().max(10_000) });

export const launchSchema = z
  .object({
    name: text(120),
    playKey: z.enum(CAMPAIGN_KEYS).nullable().catch(null).default(null),
    audience: z.enum(CAMPAIGN_AUDIENCES),
    channel: z.enum(CAMPAIGN_CHANNELS),
    ids: z
      .array(id)
      .min(1, "Pick at least one person.")
      .max(BULK_MAX, `Send to ${BULK_MAX} people or fewer at a time.`),
    subject: text(200),
    body: z.string({ error: "Write a message." }).trim().min(1, "Write a message.").max(10_000),
    /** A second version for an A/B test; half the people get it. */
    variantB: message.nullable().catch(null).default(null),
    sendTime: z.enum(SendTimeMode).catch(SendTimeMode.NOW).default(SendTimeMode.NOW),
    scheduledAt: z.coerce.date().nullable().catch(null).default(null),
    templateId: id.nullable().catch(null).default(null),
    /** A library item each contact gets their own tracked link to, added at the end. */
    materialId: id.nullable().catch(null).default(null),
    /** Messages written for one person each; everyone else gets the shared message. */
    own: z
      .array(z.object({ id, subject: text(200), body: z.string().trim().min(1).max(10_000) }))
      .max(BULK_MAX)
      .catch([])
      .default([]),
    /** Fills {{meeting_link}} for everyone in this send. */
    meetingLink: z.string().trim().max(500).catch("").default(""),
  })
  .superRefine((v, ctx) => {
    if (v.channel !== "sms" && !v.subject)
      ctx.addIssue({
        code: "custom",
        path: ["subject"],
        message: v.channel === "email" ? "Add a subject." : "Add a title.",
      });
    if (v.body.length > CAMPAIGN_BODY_MAX[v.channel])
      ctx.addIssue({
        code: "custom",
        path: ["body"],
        message: `Keep it under ${CAMPAIGN_BODY_MAX[v.channel].toLocaleString("en-GB")} characters.`,
      });
    if (v.variantB && !v.variantB.body)
      ctx.addIssue({
        code: "custom",
        path: ["variantB"],
        message: "Write version B, or remove it.",
      });
    if (v.sendTime === SendTimeMode.SCHEDULED && !v.scheduledAt)
      ctx.addIssue({ code: "custom", path: ["scheduledAt"], message: "Pick when to send." });
  });
export type LaunchInput = z.output<typeof launchSchema>;

export const campaignRefSchema = z.object({ campaignId: id });

export const draftSchema = z.object({
  playKey: z.enum(CAMPAIGN_KEYS).nullable().catch(null).default(null),
  channel: z.enum(CAMPAIGN_CHANNELS),
  tone: z.enum(TONES).catch("friendly").default("friendly"),
  language: z.enum(LANGUAGES).catch("en").default("en"),
  /** One person to write to, for a one-to-one draft from their record. */
  contactId: id.nullable().catch(null).default(null),
  goal: text(300),
  regenerate: z.boolean().catch(false).default(false),
  /** The only placeholders allowed, when some would be blank for the people it goes to. */
  fields: z
    .array(z.string().refine(isMergeField))
    .max(12)
    .nullable()
    .catch(null)
    .default(null),
});
export type DraftInput = z.output<typeof draftSchema>;

/** The compose step's draft: one shared message, and own messages for those who need one. */
export const audienceDraftSchema = draftSchema.extend({
  audience: z.enum(CAMPAIGN_AUDIENCES),
  ids: z.array(id).max(BULK_MAX).catch([]).default([]),
});
export type AudienceDraftInput = z.output<typeof audienceDraftSchema>;

export const previewSchema = z.object({
  playKey: z.enum(CAMPAIGN_KEYS).nullable().catch(null).default(null),
  audience: z.enum(CAMPAIGN_AUDIENCES),
  channel: z.enum(CAMPAIGN_CHANNELS),
  id,
  subject: text(200),
  body: z.string().max(10_000).catch("").default(""),
});

export type LaunchOutcome = {
  campaignId: string;
  status: CampaignStatus;
  sent: number;
  failed: number;
  skipped: number;
  queued: number;
  scheduledAt: Date | null;
  results: { id: string; name: string; status: string; reason: string | null }[];
};

export type CampaignRow = {
  id: string;
  name: string;
  playKey: string | null;
  channel: CampaignChannel;
  audience: string | null;
  status: CampaignStatus;
  createdBy: string;
  createdAt: Date;
  scheduledAt: Date | null;
  sentAt: Date | null;
  counts: {
    total: number;
    sent: number;
    delivered: number;
    failed: number;
    skipped: number;
    queued: number;
    replied: number;
  };
  variants: { key: string; sent: number; replied: number }[] | null;
  winner: string | null;
  /** Deals on the recipients' accounts created or moved within 30 days of the send. */
  dealsMoved: number;
  /** Leads sent to a week ago or more that never replied and are still open. */
  silentLeads: number;
  canApprove: boolean;
};

export type DraftResult = { subject: string; body: string; ai: boolean; notes: CheckNote[] };

export type OwnDraft = {
  id: string;
  name: string;
  company: string;
  /** Why they get their own message, in a line. */
  reason: string;
  subject: string;
  body: string;
};
export type AudienceDraft = { shared: DraftResult; own: OwnDraft[] };
