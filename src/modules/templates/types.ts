// templates module - types and form rules (E14-04).

import { TemplateChannel } from "@prisma/client";
import { z } from "zod";

import { STAGE_KEY_PATTERN, type StageKey } from "@/modules/pipeline/types";

import { unknownPlaceholders, type MergeFieldKey } from "./service";

export const TEMPLATE_CHANNELS = Object.values(TemplateChannel);
export const CHANNEL_LABEL: Record<TemplateChannel, string> = {
  SMS: "SMS",
  EMAIL: "Email",
  WHATSAPP: "WhatsApp",
};

/** An SMS template fits three parts; email and WhatsApp bodies may be longer. */
export const SMS_BODY_MAX = 480;
export const BODY_MAX = 4000;

const blankToNull = (v: unknown) =>
  typeof v === "string" ? (v.trim() === "" ? null : v.trim()) : (v ?? null);

const UNKNOWN = (keys: string[]) =>
  `${keys.map((k) => `{{${k}}}`).join(", ")} is not a field. Use the fields listed below.`;

/** Add or edit a template. Email needs a subject; other channels have none. */
export const templateInputSchema = z
  .object({
    name: z
      .string({ error: "Give the template a name." })
      .trim()
      .min(1, "Give the template a name.")
      .max(80, "Keep the name under 80 characters."),
    channel: z.enum(TemplateChannel, { error: "Pick SMS, Email or WhatsApp." }),
    subject: z.preprocess(
      blankToNull,
      z.string().max(150, "Keep the subject under 150 characters.").nullable(),
    ),
    body: z
      .string({ error: "Write the message." })
      .trim()
      .min(1, "Write the message.")
      .max(BODY_MAX, `Keep the message under ${BODY_MAX} characters.`),
    stageKey: z.preprocess(
      blankToNull,
      z
        .string({ error: "Pick a stage from the list." })
        .regex(STAGE_KEY_PATTERN, "Pick a stage from the list.")
        .nullable(),
    ),
  })
  .superRefine((t, ctx) => {
    if (t.channel === TemplateChannel.EMAIL && !t.subject) {
      ctx.addIssue({ code: "custom", path: ["subject"], message: "Give the email a subject." });
    }
    if (t.channel === TemplateChannel.SMS && t.body.length > SMS_BODY_MAX) {
      ctx.addIssue({
        code: "custom",
        path: ["body"],
        message: `Keep an SMS under ${SMS_BODY_MAX} characters.`,
      });
    }
    const inBody = unknownPlaceholders(t.body);
    if (inBody.length) ctx.addIssue({ code: "custom", path: ["body"], message: UNKNOWN(inBody) });
    const inSubject = t.subject ? unknownPlaceholders(t.subject) : [];
    if (inSubject.length) {
      ctx.addIssue({ code: "custom", path: ["subject"], message: UNKNOWN(inSubject) });
    }
  })
  .transform((t) => ({
    ...t,
    subject: t.channel === TemplateChannel.EMAIL ? t.subject : null,
  }));

export const templateIdSchema = z.string().min(1).max(40);

/** What a template is merged for. */
export const templateSubjectSchema = z.object({
  type: z.enum(["contact", "lead", "opportunity"]),
  id: z.string().min(1).max(40),
});
export type TemplateSubject = z.infer<typeof templateSubjectSchema>;

export const composerQuerySchema = z.object({
  channel: z.enum(TemplateChannel),
  stageKey: z.preprocess(blankToNull, z.string().regex(STAGE_KEY_PATTERN).nullable().optional()),
});

export type TemplateRow = {
  id: string;
  name: string;
  channel: TemplateChannel;
  subject: string | null;
  body: string;
  stageKey: StageKey | null;
  active: boolean;
  updatedAt: string;
};

/** A template filled in for one record, ready for the composer. */
export type ResolvedTemplate = {
  templateId: string;
  name: string;
  channel: TemplateChannel;
  subject: string | null;
  body: string;
  /** Fields with no value on this record; they are still in the text as placeholders. */
  missing: { key: MergeFieldKey; label: string }[];
};
