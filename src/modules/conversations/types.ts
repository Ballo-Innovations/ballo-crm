// conversations module - forms and views (E16-05).

import { CommitteeRole } from "@prisma/client";
import { z } from "zod";

import {
  MAX_TRANSCRIPT_CHARS,
  RETENTION_MAX_DAYS,
  RETENTION_MIN_DAYS,
  SUMMARY_LIMITS,
  type Line,
  type PersonSuggestion,
  type Segment,
  type StepLine,
} from "./service";

export const subjectSchema = z.object({
  type: z.enum(["account", "opportunity"], { error: "That record isn't available." }),
  id: z.string().min(1).max(40),
});
export type Subject = z.output<typeof subjectSchema>;

export const CONVERSATION_KINDS = ["CALL", "MEETING"] as const;
export type ConversationKind = (typeof CONVERSATION_KINDS)[number];

const blank = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : v);

export const conversationSchema = subjectSchema.extend({
  /** An engagement already on the record (a call placed through the app), to add to. */
  eventId: z.preprocess(blank, z.string().max(40).nullable().default(null)),
  kind: z.enum(CONVERSATION_KINDS, { error: "Pick a call or a meeting." }).default("CALL"),
  title: z.preprocess(
    (v) => v ?? "",
    z.string().trim().max(120, "Keep the title under 120 characters."),
  ),
  contactId: z.preprocess(blank, z.string().max(40).nullable().default(null)),
  notes: z.preprocess(
    (v) => v ?? "",
    z
      .string()
      .trim()
      .max(MAX_TRANSCRIPT_CHARS, "That is too long: keep it under 20,000 characters."),
  ),
  /** The other person was told the conversation was being recorded. */
  consent: z.preprocess((v) => v === true || v === "true", z.boolean()),
});

export const confirmSchema = z.object({
  eventId: z.string().min(1).max(40),
  tasks: z
    .array(
      z.object({
        /** Which suggested next step it is, from 0. */
        step: z.coerce.number().int().min(0),
        title: z
          .string()
          .trim()
          .min(1, "Say what the task is.")
          .max(140, "Keep the task under 140 characters."),
        dueInDays: z.coerce.number().int().min(0).max(60),
      }),
    )
    .max(SUMMARY_LIMITS.nextSteps)
    .default([]),
  members: z
    .array(
      z.object({
        contactId: z.string().min(1).max(40),
        role: z.enum(CommitteeRole, { error: "Pick a role." }),
      }),
    )
    .max(SUMMARY_LIMITS.people)
    .default([]),
});

export const recordingSettingsSchema = z.object({
  callRecording: z.boolean(),
  recordingRetentionDays: z.coerce
    .number({ error: "Enter a number of days." })
    .int("Enter a whole number of days.")
    .min(RETENTION_MIN_DAYS, `Keep recordings for at least ${RETENTION_MIN_DAYS} days.`)
    .max(RETENTION_MAX_DAYS, `Keep recordings for at most ${RETENTION_MAX_DAYS} days.`),
});

export type SavedConversation = {
  eventId: string;
  recording: boolean;
  transcript: boolean;
  summary: boolean;
};

export type ConversationRow = {
  eventId: string;
  kind: ConversationKind;
  title: string;
  occurredAt: string;
  hasRecording: boolean;
  hasTranscript: boolean;
  summary: "none" | "draft" | "confirmed";
};

export type ConversationsView = {
  /** The organisation keeps recordings. */
  recordingOn: boolean;
  retentionDays: number;
  canAdd: boolean;
  rows: ConversationRow[];
};

export type ConversationDetail = {
  eventId: string;
  kind: ConversationKind;
  title: string;
  occurredAt: string;
  /** The deal it is on, when it is on one: committee members can only be suggested for a deal. */
  opportunityId: string | null;
  recording: { mime: string; sizeBytes: number; expiresAt: string | null } | null;
  transcript: { segments: Segment[]; source: "RECORDING" | "PASTED" } | null;
  summary: {
    lines: Line[];
    nextSteps: StepLine[];
    objections: Line[];
    people: PersonSuggestion[];
    /** False when the summary came back unusable and only the transcript is shown. */
    byBrutus: boolean;
    confirmedAt: string | null;
  } | null;
  /** The account's contacts, to match a named person by hand. */
  contacts: { id: string; name: string }[];
  canEdit: boolean;
};
