// templates module - types and form rules (E14-04).

import { TemplateChannel } from "@prisma/client";
import { z } from "zod";

import { STAGE_KEY_PATTERN, type StageKey } from "@/modules/pipeline/types";
import { FONTS, type FontKey } from "@/modules/studio/service";

import {
  EMAIL_BLOCK_TYPES,
  designFromLegacy,
  designText,
  unknownPlaceholders,
  type EmailBlockType,
  type EmailDesign,
  type MergeContext,
  type MergeFieldKey,
  type TemplateUse,
} from "./service";

export const TEMPLATE_CHANNELS = Object.values(TemplateChannel);
export const CHANNEL_LABEL: Record<TemplateChannel, string> = {
  SMS: "SMS",
  EMAIL: "Email",
  WHATSAPP: "WhatsApp",
};

/** An SMS template fits three parts; email and WhatsApp bodies may be longer. */
export const SMS_BODY_MAX = 480;
/** Meta refuses a WhatsApp template body longer than this. */
export const WHATSAPP_BODY_MAX = 1024;
export const BODY_MAX = 4000;

const blankToNull = (v: unknown) =>
  typeof v === "string" ? (v.trim() === "" ? null : v.trim()) : (v ?? null);

const UNKNOWN = (keys: string[]) =>
  `${keys.map((k) => `{{${k}}}`).join(", ")} is not a field. Use the fields listed below.`;

function parseJson(v: unknown): unknown {
  if (typeof v !== "string") return v ?? null;
  if (!v.trim()) return null;
  try {
    return JSON.parse(v);
  } catch {
    return null;
  }
}

const HEX = /^#[0-9a-f]{6}$/i;
const colour = z.string().regex(HEX, "Pick a colour.");
const FONT_KEYS = Object.keys(FONTS) as [FontKey, ...FontKey[]];

/**
 * One block of a designed email. Colours are #rrggbb only and links are checked again when the
 * HTML is written (src/modules/studio/service.ts blockHtml), so nothing stored can inject markup.
 */
export const emailBlockSchema = z.object({
  id: z.string().min(1).max(40),
  type: z.enum(EMAIL_BLOCK_TYPES as [EmailBlockType, ...EmailBlockType[]]),
  text: z.string().max(2000).optional(),
  href: z.string().max(500).optional(),
  src: z.string().max(500).optional(),
  align: z.enum(["left", "center", "right"]).optional(),
  level: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional(),
  height: z.number().int().min(8).max(96).optional(),
  color: colour.optional(),
  left: z.string().max(2000).optional(),
  right: z.string().max(2000).optional(),
});

export const emailStyleSchema = z.object({
  backdrop: colour,
  canvas: colour,
  text: colour,
  accent: colour,
  font: z.enum(FONT_KEYS),
});

export const emailDesignSchema = z.object({
  style: emailStyleSchema,
  blocks: z.array(emailBlockSchema).min(1, "Add a block to the email.").max(40),
});

/** A stored design: today's shape, or the first designer's block list brought over. */
export function readDesign(raw: unknown): EmailDesign | null {
  const value = Array.isArray(raw) ? designFromLegacy(raw as Record<string, unknown>[]) : raw;
  const parsed = emailDesignSchema.safeParse(value);
  return parsed.success && parsed.data.blocks.length ? (parsed.data as EmailDesign) : null;
}

export const waButtonSchema = z.object({
  type: z.enum(["QUICK_REPLY", "URL"]),
  text: z
    .string()
    .trim()
    .min(1, "Name every button, or remove the empty one.")
    .max(25, "Keep a button under 25 characters."),
  url: z.string().trim().max(500).optional(),
});
export type WaButton = z.infer<typeof waButtonSchema>;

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
    purpose: z.preprocess(blankToNull, z.string().max(40).nullable()).optional().default(null),
    language: z.enum(["en", "bem", "nya"]).catch("en").default("en"),
    /** A designed email as JSON text; its plain-text body is made from the blocks. */
    design: z
      .preprocess((v) => {
        const parsed = parseJson(v);
        return Array.isArray(parsed)
          ? designFromLegacy(parsed as Record<string, unknown>[])
          : parsed;
      }, emailDesignSchema.nullable())
      .optional()
      .default(null),
    waName: z
      .preprocess(
        blankToNull,
        z
          .string()
          .regex(/^[a-z0-9_]{1,512}$/, "Use lower case letters, numbers and underscores.")
          .nullable(),
      )
      .optional()
      .default(null),
    waCategory: z
      .preprocess(blankToNull, z.enum(["UTILITY", "MARKETING"]).nullable())
      .optional()
      .default(null),
    waHeader: z
      .preprocess(
        blankToNull,
        z.string().max(60, "Keep the header under 60 characters.").nullable(),
      )
      .optional()
      .default(null),
    waFooter: z
      .preprocess(
        blankToNull,
        z.string().max(60, "Keep the footer under 60 characters.").nullable(),
      )
      .optional()
      .default(null),
    waButtons: z
      .preprocess(parseJson, z.array(waButtonSchema).max(3, "Up to three buttons.").nullable())
      .optional()
      .default(null),
  })
  .superRefine((t, ctx) => {
    const designed = t.channel === TemplateChannel.EMAIL && t.design;
    if (designed && !designText(t.design as EmailDesign).trim()) {
      ctx.addIssue({ code: "custom", path: ["body"], message: "Write the message." });
    }
    if (t.channel === TemplateChannel.EMAIL && !t.subject) {
      ctx.addIssue({ code: "custom", path: ["subject"], message: "Give the email a subject." });
    }
    if (t.channel === TemplateChannel.WHATSAPP && t.body.length > WHATSAPP_BODY_MAX) {
      ctx.addIssue({
        code: "custom",
        path: ["body"],
        message: "Keep the message under 1,024 characters.",
      });
    }
    if (t.channel === TemplateChannel.SMS && t.body.length > SMS_BODY_MAX) {
      ctx.addIssue({
        code: "custom",
        path: ["body"],
        message: `Keep an SMS under ${SMS_BODY_MAX} characters.`,
      });
    }
    const inBody = unknownPlaceholders(designed ? designText(t.design as EmailDesign) : t.body);
    if (inBody.length) ctx.addIssue({ code: "custom", path: ["body"], message: UNKNOWN(inBody) });
    const inSubject = t.subject ? unknownPlaceholders(t.subject) : [];
    if (inSubject.length) {
      ctx.addIssue({ code: "custom", path: ["subject"], message: UNKNOWN(inSubject) });
    }
  })
  .transform((t) => {
    const wa = t.channel === TemplateChannel.WHATSAPP;
    const design = t.channel === TemplateChannel.EMAIL ? (t.design as EmailDesign | null) : null;
    return {
      ...t,
      // A designed email's body is always the words of its blocks.
      body: design ? designText(design) : t.body,
      // Email has a subject; a WhatsApp message keeps it as its title; an SMS has neither.
      subject: t.channel === TemplateChannel.SMS ? null : t.subject,
      design,
      waName: wa ? t.waName : null,
      waCategory: wa ? t.waCategory : null,
      waHeader: wa ? t.waHeader : null,
      waFooter: wa ? t.waFooter : null,
      waButtons: wa ? t.waButtons : null,
    };
  });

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
  purpose: string | null;
  language: string;
  design: EmailDesign | null;
  approval: "DRAFT" | "PENDING" | "APPROVED" | "REJECTED";
  waName: string | null;
  waCategory: string | null;
  waHeader: string | null;
  waFooter: string | null;
  waButtons: WaButton[] | null;
  waStatus: "NOT_SUBMITTED" | "PENDING" | "APPROVED" | "REJECTED";
  waReason: string | null;
  /** When it was last sent to Meta for review. */
  waSubmittedAt: string | null;
  /** Campaign sends that used it, and how many got a reply. */
  stats?: { sent: number; replied: number };
};

/** A template as the library page shows it: who wrote and changed it, and where it is used. */
export type LibraryTemplate = TemplateRow & {
  stats: { sent: number; replied: number };
  used: TemplateUse[];
  /** Who wrote it, and their role, when they are still a member. */
  writer: { name: string; role: string } | null;
  /** Who changed it last, from the audit log. */
  changedBy: string | null;
};

/** A record the preview fills a template in for ("Preview as"). */
export type PreviewPerson = {
  /** `<type>:<id>`, or "example" when the organisation has no records yet. */
  key: string;
  kind: "lead" | "opportunity" | "contact" | "example";
  name: string;
  /** The account, family or household it belongs to. */
  company: string | null;
  stageKey: string | null;
  phone: string | null;
  email: string | null;
  values: MergeContext;
};

/** Add campaign templates: the plays and channels picked. */
export const campaignTemplatesSchema = z.object({
  keys: z.array(z.string().min(1).max(40)).min(1, "Pick at least one campaign.").max(40),
  channels: z.array(z.enum(TemplateChannel)).min(1, "Pick at least one channel.").max(3),
});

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
