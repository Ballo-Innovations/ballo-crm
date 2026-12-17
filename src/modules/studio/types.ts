// studio module - Content studio: the brand kit and the content plans, kept for the whole team.

import { TemplateChannel } from "@prisma/client";
import { z } from "zod";

export const BRAND_TONES = [
  "Friendly",
  "Professional",
  "Direct",
  "Warm",
  "Playful",
  "Formal",
] as const;
export type BrandTone = (typeof BRAND_TONES)[number];

export const BRAND_LANGUAGES = ["English", "Bemba", "Nyanja", "Tonga", "Lozi", "French"] as const;

export const BRAND_COLOURS = ["primary", "secondary", "accent", "neutral"] as const;
export type BrandColour = (typeof BRAND_COLOURS)[number];

/** The lists of the kit that grow one entry at a time. */
export const BRAND_LISTS = ["products", "good", "bad"] as const;
export type BrandList = (typeof BRAND_LISTS)[number];

const words = (max: number, tooLong: string) => z.string().trim().max(max, tooLong).default("");
const hex = z
  .string()
  .trim()
  .regex(/^#[0-9a-f]{6}$/i, "Use a colour like #1a73e8.");
const itemId = z.string().trim().min(1).max(40);

export const brandProductSchema = z.object({
  id: itemId,
  name: z
    .string()
    .trim()
    .min(1, "Give the product a name.")
    .max(120, "Keep the name under 120 characters."),
  description: words(600, "Keep the description under 600 characters."),
  price: words(60, "Keep the price under 60 characters."),
  link: z
    .string()
    .trim()
    .max(300, "Keep the link under 300 characters.")
    .refine(
      (v) => v === "" || /^https?:\/\/\S+$/i.test(v),
      "Use a web address that starts with https://",
    )
    .default(""),
});
export type BrandProduct = z.infer<typeof brandProductSchema>;

export const brandExampleSchema = z.object({
  id: itemId,
  text: z
    .string()
    .trim()
    .min(1, "Write the message.")
    .max(1000, "Keep the message under 1,000 characters."),
  why: words(300, "Keep it under 300 characters."),
});
export type BrandExample = z.infer<typeof brandExampleSchema>;

/** The voice and the look: everything on the Profile and Colours tabs, saved together. */
export const brandProfileSchema = z.object({
  tagline: words(120, "Keep the tagline under 120 characters."),
  value: words(600, "Keep it under 600 characters."),
  tones: z.array(z.enum(BRAND_TONES)).max(BRAND_TONES.length).default([]),
  language: z.enum(BRAND_LANGUAGES).default("English"),
  avoidWords: z
    .array(z.string().trim().min(1).max(40, "Keep each word under 40 characters."))
    .max(50, "Keep the list to 50 words.")
    .default([]),
  customers: words(300, "Keep it under 300 characters."),
  headingFont: words(60, "Keep the font name under 60 characters."),
  bodyFont: words(60, "Keep the font name under 60 characters."),
  colours: z.object({ primary: hex, secondary: hex, accent: hex, neutral: hex }),
});
export type BrandProfile = z.infer<typeof brandProfileSchema>;

export const BRAND_LIST_MAX: Record<BrandList, number> = { products: 50, good: 30, bad: 30 };

export const brandKitSchema = brandProfileSchema.extend({
  products: z.array(brandProductSchema).max(BRAND_LIST_MAX.products).default([]),
  good: z.array(brandExampleSchema).max(BRAND_LIST_MAX.good).default([]),
  bad: z.array(brandExampleSchema).max(BRAND_LIST_MAX.bad).default([]),
});
export type BrandKit = z.infer<typeof brandKitSchema>;

export const EMPTY_BRAND_KIT: BrandKit = {
  tagline: "",
  value: "",
  tones: [],
  language: "English",
  avoidWords: [],
  customers: "",
  headingFont: "",
  bodyFont: "",
  colours: { primary: "#111111", secondary: "#b7e34c", accent: "#1a73e8", neutral: "#f2f2ee" },
  products: [],
  good: [],
  bad: [],
};

/** One product or example added to the kit, at a place in its list (Undo puts it back there). */
export const brandAddSchema = z.discriminatedUnion("list", [
  z.object({
    list: z.literal("products"),
    item: brandProductSchema,
    at: z.number().int().min(0).optional(),
  }),
  z.object({
    list: z.literal("good"),
    item: brandExampleSchema,
    at: z.number().int().min(0).optional(),
  }),
  z.object({
    list: z.literal("bad"),
    item: brandExampleSchema,
    at: z.number().int().min(0).optional(),
  }),
]);
export type BrandAdd = z.infer<typeof brandAddSchema>;

export const brandRemoveSchema = z.object({ list: z.enum(BRAND_LISTS), id: itemId });

// ---------- Content plans ----------

export const PLAN_MAX_ITEMS = 20;
export const PLAN_MAX_DAYS = 90;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
export const isDay = (v: string) => DAY.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
const day = (message: string) => z.string().trim().refine(isDay, message);

/** What a plan is made from; the messages are built from it (service.ts buildPlan). */
export const planInputSchema = z.object({
  goal: z
    .string()
    .trim()
    .min(1, "Say what the campaign is for.")
    .max(120, "Keep the goal under 120 characters."),
  startsOn: day("Pick the first day."),
  days: z.coerce
    .number()
    .int()
    .min(1, `Spread it over 1 to ${PLAN_MAX_DAYS} days.`)
    .max(PLAN_MAX_DAYS, `Spread it over 1 to ${PLAN_MAX_DAYS} days.`),
  count: z.coerce
    .number()
    .int()
    .min(1, `Plan 1 to ${PLAN_MAX_ITEMS} messages.`)
    .max(PLAN_MAX_ITEMS, `Plan 1 to ${PLAN_MAX_ITEMS} messages.`),
  channels: z
    .array(z.enum(TemplateChannel))
    .min(1, "Pick at least one channel.")
    .max(3)
    .refine((cs) => new Set(cs).size === cs.length, "Pick each channel once."),
});
export type PlanInput = z.infer<typeof planInputSchema>;

/** One message of a plan as it is stored. */
export const planItemSchema = z.object({
  sendOn: day("Pick the day."),
  channel: z.enum(TemplateChannel),
  moment: z.string().trim().min(1).max(60),
  rationale: z.string().trim().max(300),
  subject: z.string().trim().max(200),
  body: z.string().trim().min(1).max(4000),
});

/** A plan kept in a browser by the old studio, brought over as it was written. */
export const keptPlanSchema = z.object({
  goal: planInputSchema.shape.goal,
  startsOn: day("Pick the first day."),
  days: planInputSchema.shape.days,
  channels: z.array(z.enum(TemplateChannel)).min(1).max(3),
  items: z.array(planItemSchema).min(1).max(PLAN_MAX_ITEMS),
});
export type KeptPlan = z.infer<typeof keptPlanSchema>;

export const idSchema = z.string().trim().min(1).max(40);

/** A deleted plan as it was, so Undo can put it back with the same ids. */
export const planSnapshotSchema = keptPlanSchema.extend({
  id: idSchema,
  items: z
    .array(planItemSchema.extend({ id: idSchema, templateId: idSchema.nullable() }))
    .min(1)
    .max(PLAN_MAX_ITEMS),
});
export type PlanSnapshot = z.infer<typeof planSnapshotSchema>;

/** Everything one browser kept, sent once by "Bring over what this browser kept". */
export const bringOverSchema = z.object({
  kit: brandKitSchema.nullable(),
  plans: z.array(keptPlanSchema).max(50),
  templates: z.array(z.record(z.string(), z.string())).max(200),
});
export type BringOver = z.infer<typeof bringOverSchema>;

export type BroughtOver = { kit: boolean; plans: number; templates: number; skipped: number };

// ---------- What the page reads ----------

export type PlanItemRow = {
  id: string;
  position: number;
  /** The day it goes, YYYY-MM-DD. */
  sendOn: string;
  channel: TemplateChannel;
  moment: string;
  rationale: string;
  subject: string;
  body: string;
  template: { id: string; name: string } | null;
};

export type PlanRow = {
  id: string;
  goal: string;
  startsOn: string;
  days: number;
  channels: TemplateChannel[];
  createdById: string | null;
  createdBy: string | null;
  createdAt: string;
  items: PlanItemRow[];
};

export type StudioData = {
  kit: BrandKit;
  /** False until someone saves the kit, so the page can say it is not set up yet. */
  kitSaved: boolean;
  plans: PlanRow[];
};

export type StudioViewer = {
  id: string;
  /** Admins, managers and marketing change the brand kit and save plan messages as templates. */
  canEditKit: boolean;
  /** Managers and admins may delete anyone's plan; others only their own. */
  canDeleteAny: boolean;
};
