import { z } from "zod";

import type { CallOutcome } from "@/modules/integrations/types";

// calls module (E14-11) - calling from the app: one call, its wrap-up, and the call list.

export const callTargetSchema = z.object({
  type: z.enum(["contact", "lead"], { error: "That person isn't available." }),
  id: z.string({ error: "That person isn't available." }).trim().min(1).max(40),
});
export type CallTarget = z.infer<typeof callTargetSchema>;

export const placeCallSchema = callTargetSchema.extend({
  /** Leave the saved voicemail message if nobody picks up. */
  voicemail: z.boolean().optional(),
});

/** Where a call is logged: an engagement event (a contact) or a lead message (a lead). */
export const callRefSchema = z.object({
  kind: z.enum(["event", "leadMessage"], { error: "That call isn't available." }),
  id: z.string({ error: "That call isn't available." }).trim().min(1).max(40),
});
export type CallRef = z.infer<typeof callRefSchema>;

export const NOTE_MAX = 1000;
export const VOICEMAIL_MAX = 300;

export const wrapUpSchema = z.object({
  ref: callRefSchema,
  note: z
    .string()
    .trim()
    .max(NOTE_MAX, `Keep the note under ${NOTE_MAX.toLocaleString("en")} characters.`)
    .optional(),
  /** The next task, as the task form takes it; left out when there is none. */
  task: z
    .object({
      title: z.string(),
      dueDate: z.string(),
      dueTime: z.string().optional(),
    })
    .optional(),
});

export const voicemailSchema = z.object({
  message: z
    .string({ error: "Write the message to leave." })
    .trim()
    .max(VOICEMAIL_MAX, `Keep the message under ${VOICEMAIL_MAX} characters.`),
});

export const CALL_LIST_SOURCES = ["leads", "tasks"] as const;
export type CallListSource = (typeof CALL_LIST_SOURCES)[number];

export const callListSchema = z.object({
  source: z.enum(CALL_LIST_SOURCES, { error: "Pick a list to call through." }),
  /** Leads: the list's own search and status filter, as the Leads page has them. */
  q: z.string().trim().max(200).optional(),
  status: z.array(z.string().max(40)).max(12).optional(),
});

/** One call as the dialog shows it. */
export type CallView = {
  ref: CallRef;
  callId: string;
  ended: boolean;
  outcome: CallOutcome | null;
  durationSeconds: number | null;
  startedAt: string;
  voicemailLeft: boolean;
};

export type CallListItem = {
  /** Unique in the list: the task id for a task, else the target. */
  key: string;
  target: CallTarget;
  name: string;
  /** The company or account, when the name is a person. */
  about: string | null;
  phone: string;
  /** A task: what it says; null for a lead from the list. */
  task: { id: string; title: string; dueAt: string } | null;
  /** On the do-not-contact list: shown, and skipped. */
  blocked: boolean;
};

export type CallList = {
  source: CallListSource;
  items: CallListItem[];
  /** People the filter matched who have no phone number. */
  withoutPhone: number;
  /** True when the filter matched more than the list holds. */
  capped: boolean;
};

export type CallSettings = {
  canCall: boolean;
  voicemailMessage: string;
  /** Whether a saved message can be left on this server. */
  voicemailSupported: boolean;
  /** False where calls go to the test service, not a real phone. */
  live: boolean;
};

/** The most people one call list holds. */
export const CALL_LIST_MAX = 100;
