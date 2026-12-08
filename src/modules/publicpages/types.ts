// publicpages module - public forms and booking pages (E21-12). Types and zod schemas.

import { PublicPageKind } from "@prisma/client";
import { z } from "zod";

export const FIELD_TYPES = ["TEXT", "EMAIL", "PHONE", "LONG_TEXT", "CHECKBOX"] as const;
export type FieldType = (typeof FIELD_TYPES)[number];
export const FIELD_TYPE_LABEL: Record<FieldType, string> = {
  TEXT: "Short answer",
  EMAIL: "Email",
  PHONE: "Phone",
  LONG_TEXT: "Long answer",
  CHECKBOX: "Tick box",
};

/** Keys with a meaning: they fill the lead's own fields. Any other key is kept as an answer. */
export const NAME_KEY = "name";
export const EMAIL_KEY = "email";
export const PHONE_KEY = "phone";
export const COMPANY_KEY = "company";

export const MAX_FIELDS = 12;
export const BOOKING_DAYS = 14;
/** A slot must start at least this long from now. */
export const NOTICE_MINUTES = 60;

export const pageFieldSchema = z.object({
  key: z
    .string()
    .trim()
    .regex(/^[a-z][a-z0-9_]{0,39}$/, "Use lower-case letters, numbers and _ for the key."),
  label: z.string().trim().min(1, "Give the question a label.").max(120),
  type: z.enum(FIELD_TYPES),
  required: z.boolean().default(false),
});
export type PageField = z.output<typeof pageFieldSchema>;

const blankToNull = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : v);

export const savePageSchema = z
  .object({
    id: z.preprocess(blankToNull, z.string().max(64).nullable().default(null)),
    kind: z.enum(PublicPageKind),
    slug: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9][a-z0-9-]{1,59}$/, "Use 2 to 60 lower-case letters, numbers and hyphens."),
    title: z.string().trim().min(1, "Give the page a title.").max(120),
    intro: z.preprocess(blankToNull, z.string().trim().max(600).nullable().default(null)),
    fields: z.array(pageFieldSchema).max(MAX_FIELDS, `Keep it to ${MAX_FIELDS} questions.`),
    consentText: z.preprocess(blankToNull, z.string().trim().max(300).nullable().default(null)),
    thankYou: z.string().trim().min(1, "Say what people see after sending.").max(600),
    active: z.boolean().default(true),
    minutes: z.coerce.number().int().min(10).max(240).nullable().default(null),
    ownerIds: z.array(z.string().max(64)).max(20).default([]),
    weekdays: z.array(z.number().int().min(0).max(6)).max(7).default([]),
    startMinute: z.coerce.number().int().min(0).max(1440).nullable().default(null),
    endMinute: z.coerce.number().int().min(0).max(1440).nullable().default(null),
  })
  .superRefine((p, ctx) => {
    const keys = p.fields.map((f) => f.key);
    if (new Set(keys).size !== keys.length) {
      ctx.addIssue({
        code: "custom",
        path: ["fields"],
        message: "Each question needs its own key.",
      });
    }
    if (!keys.includes(NAME_KEY)) {
      ctx.addIssue({ code: "custom", path: ["fields"], message: 'Keep the "name" question.' });
    }
    if (!keys.includes(EMAIL_KEY) && !keys.includes(PHONE_KEY)) {
      ctx.addIssue({
        code: "custom",
        path: ["fields"],
        message: 'Ask for an "email" or a "phone" so you can reply.',
      });
    }
    if (p.kind === PublicPageKind.BOOKING) {
      if (!p.minutes)
        ctx.addIssue({ code: "custom", path: ["minutes"], message: "Set the length." });
      if (!p.ownerIds.length)
        ctx.addIssue({ code: "custom", path: ["ownerIds"], message: "Pick who can be booked." });
      if (!p.weekdays.length)
        ctx.addIssue({ code: "custom", path: ["weekdays"], message: "Pick the days." });
      if (p.startMinute === null || p.endMinute === null || p.endMinute <= p.startMinute) {
        ctx.addIssue({ code: "custom", path: ["endMinute"], message: "End after the start." });
      }
    }
  });
export type SavePageInput = z.output<typeof savePageSchema>;

export type PublicResult =
  | { ok: true; message: string; startsAt?: string }
  | {
      ok: false;
      code: "RATE_LIMITED" | "VALIDATION" | "NOT_FOUND" | "FORBIDDEN" | "TAKEN" | "INTERNAL";
      message: string;
      fields?: Record<string, string>;
    };

export const DEFAULT_FIELDS: PageField[] = [
  { key: NAME_KEY, label: "Your name", type: "TEXT", required: true },
  { key: EMAIL_KEY, label: "Email", type: "EMAIL", required: true },
  { key: PHONE_KEY, label: "Phone", type: "PHONE", required: false },
  { key: "message", label: "Anything we should know?", type: "LONG_TEXT", required: false },
];

/**
 * A form drafted by Brutus (or the template), for the editor to show before anything is saved.
 * The same field rules as a saved page, so a draft never leaves the editor in a state it can't save.
 */
export const formDraftSchema = z.object({
  title: z.string().trim().min(1).max(120),
  intro: z.string().trim().max(600).nullable(),
  fields: z.array(pageFieldSchema).min(1).max(MAX_FIELDS),
  consentText: z.string().trim().max(300).nullable(),
  thankYou: z.string().trim().min(1).max(600),
});
export type FormDraft = z.output<typeof formDraftSchema>;

/** What the admin types: what the form is for. */
export const draftFormSchema = z.object({
  purpose: z
    .string()
    .trim()
    .min(8, "Say in a few words what the form is for.")
    .max(600, "Keep it to 600 characters."),
});
