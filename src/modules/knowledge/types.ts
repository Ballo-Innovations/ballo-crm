// knowledge module - the sheet form and views (E15-02).

import type { Role } from "@prisma/client";
import { z } from "zod";

import type { SheetContent } from "./service";

/** Who writes product sheets; everyone else reads them. */
export const KNOWLEDGE_EDITORS: readonly Role[] = ["ADMIN", "MANAGER"];

const text = (max: number, what: string) =>
  z.string().trim().max(max, `Keep ${what} under ${max} characters.`).optional().default("");

export const knowledgeInputSchema = z.object({
  summary: text(1000, "the summary"),
  audience: text(600, "who it is for"),
  benefits: z
    .array(z.string().trim().max(200, "Keep each benefit under 200 characters."))
    .max(12, "Use up to 12 benefits.")
    .optional()
    .default([])
    .transform((rows) => rows.filter(Boolean)),
  specs: z
    .array(
      z.object({
        name: z.string().trim().max(80, "Keep the spec name under 80 characters."),
        value: z.string().trim().max(300, "Keep the value under 300 characters."),
      }),
    )
    .max(30, "Use up to 30 specs.")
    .optional()
    .default([])
    .superRefine((rows, ctx) => {
      rows.forEach((r, i) => {
        if (r.name && !r.value) {
          ctx.addIssue({ code: "custom", path: [i, "value"], message: "Give this spec a value." });
        }
        if (!r.name && r.value) {
          ctx.addIssue({ code: "custom", path: [i, "name"], message: "Name this spec." });
        }
      });
    })
    .transform((rows) => rows.filter((r) => r.name && r.value)),
  sla: text(1000, "the service level"),
  prerequisites: text(1000, "the prerequisites"),
  availability: text(1000, "availability and coverage"),
  faqs: z
    .array(
      z.object({
        question: z.string().trim().max(300, "Keep the question under 300 characters."),
        answer: z.string().trim().max(2000, "Keep the answer under 2000 characters."),
      }),
    )
    .max(30, "Use up to 30 questions.")
    .optional()
    .default([])
    .superRefine((rows, ctx) => {
      rows.forEach((r, i) => {
        if (r.question && !r.answer) {
          ctx.addIssue({ code: "custom", path: [i, "answer"], message: "Write the answer." });
        }
        if (!r.question && r.answer) {
          ctx.addIssue({ code: "custom", path: [i, "question"], message: "Write the question." });
        }
      });
    })
    .transform((rows) => rows.filter((r) => r.question && r.answer)),
});
export type KnowledgeInput = z.input<typeof knowledgeInputSchema>;

export type ProductSheet = SheetContent & {
  code: string;
  name: string;
  category: string;
  listPrice: number;
  completeness: { done: number; total: number; missing: string[] };
  updatedAt: string | null;
  updatedBy: string | null;
};

export type SheetsView = { sheets: ProductSheet[]; canEdit: boolean };
