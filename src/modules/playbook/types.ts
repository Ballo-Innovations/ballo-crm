// playbook module - forms and views (E15-08).

import { type Role } from "@prisma/client";
import type { StageKey as Stage } from "@/modules/pipeline/types";
import { z } from "zod";

import { CLOSED_STAGES, STAGE_KEY_PATTERN } from "@/modules/pipeline/types";

import { cleanQuestions } from "./service";
import { sectorKeySchema, type SectorKey } from "@/modules/sectors/types";

/** Who keeps objections and discovery guides; everyone reads and uses them. */
export const PLAYBOOK_EDITORS: readonly Role[] = ["ADMIN", "MANAGER"];

const blankToNull = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : v);

export const objectionInputSchema = z.object({
  text: z
    .string()
    .trim()
    .min(1, "Write the objection as a buyer says it.")
    .max(300, "Keep the objection under 300 characters."),
  answer: z
    .string()
    .trim()
    .min(1, "Write the approved answer.")
    .max(2000, "Keep the answer under 2000 characters."),
  productCode: z.preprocess(blankToNull, z.string().trim().max(20).nullable().optional()),
  sector: z.preprocess(blankToNull, sectorKeySchema.nullable().optional()),
});
export type ObjectionInput = z.input<typeof objectionInputSchema>;

export const guideInputSchema = z.object({
  productCode: z.string().trim().min(1, "Pick a product.").max(20),
  stageKey: z
    .string({ error: "Pick an open stage." })
    .regex(STAGE_KEY_PATTERN, "Pick an open stage.")
    // Discovery questions are asked of open deals; whether the organisation has the stage is
    // the mutation's check (E12-17).
    .refine((s) => !CLOSED_STAGES.includes(s), "Pick an open stage."),
  questions: z
    .array(z.string().max(300, "Keep each question under 300 characters."))
    .max(20, "Use up to 20 questions.")
    .transform(cleanQuestions),
});
export type GuideInput = z.input<typeof guideInputSchema>;

export const discoveryAnswerSchema = z.object({
  question: z.string().trim().min(1, "Pick a question.").max(300),
  answer: z.string().trim().max(2000, "Keep the answer under 2000 characters.").default(""),
  guideId: z.preprocess(blankToNull, z.string().max(40).nullable().optional()),
});

export type ObjectionView = {
  id: string;
  text: string;
  answer: string;
  productCode: string | null;
  productName: string | null;
  sector: SectorKey | null;
  updatedAt: string;
};

export type GuideView = {
  id: string;
  productCode: string;
  productName: string;
  stageKey: Stage;
  questions: string[];
  updatedAt: string;
};

export type PlaybookView = {
  objections: ObjectionView[];
  guides: GuideView[];
  products: { code: string; name: string }[];
  canEdit: boolean;
};

export type DiscoveryItem = {
  question: string;
  guideId: string | null;
  productName: string | null;
  answered: boolean;
  answer: string;
  answeredBy: string | null;
  answeredAt: string | null;
};

export type DealDiscovery = {
  stage: Stage;
  /** The guide's questions, then any answered question no longer in a guide. */
  items: DiscoveryItem[];
  /** The deal has products, and an open stage, but no guide covers them. */
  noGuide: boolean;
  closed: boolean;
  hasProducts: boolean;
  canEdit: boolean;
};
