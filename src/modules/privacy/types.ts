// privacy module - do-not-contact list, opt-out replies and retention of lead data (E13-46,
// docs/01-product/05-lead-engine-spec.md section 9). Types, tables and zod schemas. Enums come
// from Prisma.

import { DataRequestKind, DoNotContactKind, type DataRequestStatus } from "@prisma/client";
import { z } from "zod";

import { OUTCOME_MAX, SUBJECT_MAX, type RequestState } from "./requests";

/** Where a do-not-contact entry came from (DoNotContact.origin). */
export const DNC_ORIGIN = { manual: "MANUAL", stopReply: "STOP_REPLY", import: "IMPORT" } as const;
export type DncOrigin = (typeof DNC_ORIGIN)[keyof typeof DNC_ORIGIN];

/** One normalised entry: what ingestLead and the send guard compare. */
export type DncKey = { kind: DoNotContactKind; value: string };

export type DncRow = {
  id: string;
  kind: DoNotContactKind;
  value: string;
  reason: string | null;
  origin: string;
  createdAt: Date;
};

export const DNC_KIND_LABEL: Record<DoNotContactKind, string> = {
  EMAIL: "Email",
  PHONE: "Phone",
  DOMAIN: "Domain",
  CHANNEL_ID: "Channel id",
};

/**
 * Opt-out words, matched against a whole message once case, punctuation and a polite word
 * ("please", "thanks") are ignored. A message that only contains one of these is an opt-out;
 * "Stop by our office" is not.
 *
 * English: the carrier-standard keywords. Bemba and Nyanja: common ways to say "stop", "leave
 * me" and "do not send me (messages)". These were chosen without a native speaker: they should
 * be reviewed by one before relying on them for anything but the obvious cases.
 */
export const STOP_PHRASES: Readonly<Record<"en" | "bem" | "nya", readonly string[]>> = {
  en: [
    "stop",
    "stop all",
    "stopall",
    "unsubscribe",
    "opt out",
    "optout",
    "cancel",
    "end",
    "quit",
    "remove me",
    "stop messaging me",
    "do not contact me",
    "dont contact me",
  ],
  // Bemba: "leka" (stop), "lekeni" (stop, polite), "lekeni ukuntumina" (stop sending to me),
  // "mwilantumina" (do not send me), "nshilefwaya" (I do not want).
  bem: ["leka", "lekeni", "lekeni ukuntumina", "mwilantumina", "nshilefwaya"],
  // Nyanja: "siya" / "siyani" (stop, leave it), "lekani" (stop), "musanditumire" (do not send
  // me), "sindifuna" (I do not want).
  nya: ["siya", "siyani", "lekani", "musanditumire", "sindifuna"],
};

/** Words around an opt-out that do not change it ("STOP please", "unsubscribe, thanks"). */
export const POLITE_WORDS: readonly string[] = [
  "please",
  "pls",
  "plz",
  "thanks",
  "thank you",
  "now",
  "chonde", // Nyanja: please
  "napapata", // Bemba: please
];

/** The one reply someone gets after opting out. */
export const OPT_OUT_CONFIRMATION =
  "You have been unsubscribed. We will not message you again from this number or address.";

// ---------- Retention (spec section 9) ----------

export type RetentionKind = "REJECTED_LEADS" | "RAW_INTAKE" | "REJECTED_MESSAGES" | "PAGE_TEXT";

export type RetentionRule = {
  label: string;
  defaultDays: number;
  minDays: number;
  maxDays: number;
};

/**
 * How long lead data is kept: 90 days by default; an organisation may choose within the limits.
 * REJECTED_LEADS: leads turned down (by a person or triage), counted from their last change.
 * RAW_INTAKE: the raw payload a channel sent (Lead.intake), counted from the lead's creation.
 * REJECTED_MESSAGES: messages of rejected leads, counted from when they were sent.
 * PAGE_TEXT: what the page fetcher and web search recorded (IntegrationLog WEB and SEARCH rows).
 */
export const RETENTION: Readonly<Record<RetentionKind, RetentionRule>> = {
  REJECTED_LEADS: { label: "Rejected leads", defaultDays: 90, minDays: 30, maxDays: 365 },
  RAW_INTAKE: { label: "Raw intake payloads", defaultDays: 90, minDays: 30, maxDays: 730 },
  REJECTED_MESSAGES: {
    label: "Messages of rejected leads",
    defaultDays: 90,
    minDays: 30,
    maxDays: 365,
  },
  PAGE_TEXT: { label: "Fetched page text", defaultDays: 90, minDays: 7, maxDays: 365 },
};

export type RetentionOverrides = Partial<Record<RetentionKind, number>>;

export type RetentionResult = Record<RetentionKind, number> & { ranAt: string };

/** The enrichment key the decision-makers enricher (E13-39) keeps its suggested people under. */
export const DECISION_MAKERS_KEY = "decisionMakers";

/** Enrichment keys that hold where a personal field came from (set by ingestLead). */
export const PERSONAL_FIELDS = ["contactName", "email", "phone"] as const;

// ---------- Admin input ----------

export const dncInputSchema = z.object({
  kind: z.enum(DoNotContactKind, { error: "Pick what kind of entry it is." }),
  value: z
    .string({ error: "Enter the email, phone, domain or id." })
    .trim()
    .min(1, "Enter the email, phone, domain or id.")
    .max(200, "Keep it under 200 characters."),
  reason: z
    .string()
    .trim()
    .max(300, "Keep the reason under 300 characters.")
    .optional()
    .transform((v) => v || null),
});

export const dncImportSchema = z.object({
  text: z
    .string({ error: "Paste the list or choose a file." })
    .trim()
    .min(1, "Paste the list or choose a file.")
    .max(200_000, "The list is too long. Import at most 2,000 lines at a time."),
});

export const dncIdSchema = z.object({ id: z.string().trim().min(1).max(40) });

export const personSchema = z
  .object({
    email: z.string().trim().max(200).optional(),
    phone: z.string().trim().max(40).optional(),
  })
  .refine((v) => !!(v.email || v.phone), {
    message: "Enter an email or a phone number.",
    path: ["email"],
  });

/** One line of an import that could not be read, for the admin to fix. */
export type ImportProblem = { line: number; text: string; reason: string };

export type ImportResult = { added: number; alreadyListed: number; problems: ImportProblem[] };

/** At most this many lines in one import. */
export const IMPORT_MAX_LINES = 2000;

const days = (kind: RetentionKind) => {
  const r = RETENTION[kind];
  const msg = `${r.label}: choose ${r.minDays} to ${r.maxDays} days.`;
  return z.coerce.number({ error: msg }).int(msg).min(r.minDays, msg).max(r.maxDays, msg);
};

/** The periods an admin sets on the Do-not-contact tab, each within its limits. */
export const retentionSchema = z.object({
  REJECTED_LEADS: days("REJECTED_LEADS"),
  RAW_INTAKE: days("RAW_INTAKE"),
  REJECTED_MESSAGES: days("REJECTED_MESSAGES"),
  PAGE_TEXT: days("PAGE_TEXT"),
});

export type RetentionSetting = { kind: RetentionKind; days: number } & RetentionRule;

// ---------- Data protection requests (E21-22) ----------

export const dataRequestSchema = z.object({
  kind: z.enum(DataRequestKind, { error: "Pick what was asked for." }),
  accountId: z
    .string()
    .max(60)
    .nullable()
    .optional()
    .transform((v) => v?.trim() || null),
  subject: z
    .string({ error: "Say who asked." })
    .trim()
    .min(1, "Say who asked.")
    .max(SUBJECT_MAX, `Keep it under ${SUBJECT_MAX} characters.`),
  receivedOn: z
    .string({ error: "Pick the day the request arrived." })
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Pick the day the request arrived.")
    .transform((v) => new Date(`${v}T00:00:00.000Z`))
    .refine((d) => !Number.isNaN(d.getTime()), "Pick the day the request arrived."),
});

const outcome = z
  .string()
  .trim()
  .max(OUTCOME_MAX, `Keep it under ${OUTCOME_MAX} characters.`)
  .nullable()
  .optional()
  .transform((v) => v || null);

export const completeRequestSchema = z.object({
  id: z.string().trim().min(1).max(40),
  outcome,
});

export const refuseRequestSchema = z.object({
  id: z.string().trim().min(1).max(40),
  outcome: z
    .string({ error: "Say why it is refused." })
    .trim()
    .min(1, "Say why it is refused.")
    .max(OUTCOME_MAX, `Keep it under ${OUTCOME_MAX} characters.`),
});

export type DataRequestRow = {
  id: string;
  kind: DataRequestKind;
  status: DataRequestStatus;
  state: RequestState;
  subject: string;
  account: { id: string; name: string } | null;
  receivedAt: Date;
  dueAt: Date;
  /** "Due in 12 days", "3 days overdue"; empty once closed. */
  due: string;
  completedAt: Date | null;
  outcome: string | null;
};
