// handover module - won-deal handover and onboarding milestones (E19-04).

import type { HandoverStatus, Lifecycle } from "@prisma/client";
import { z } from "zod";

export const HANDOVER_STATUS_LABEL: Record<HandoverStatus, string> = {
  OPEN: "Not started",
  IN_PROGRESS: "In progress",
  DONE: "Live",
};

/** One step of a checklist template: what to do, and how many days after the win it is due. */
export const templateStepSchema = z.object({
  label: z.string().trim().min(1, "Name the step.").max(120),
  dueDays: z.coerce.number().int().min(0, "0 or more days.").max(365, "At most 365 days."),
});
export type TemplateStep = z.infer<typeof templateStepSchema>;

export const templateInputSchema = z.object({
  productCode: z
    .string()
    .trim()
    .max(40)
    .optional()
    .transform((v) => v || null),
  /** One step a line: "Kick-off call | 3". A line without a number is due on the win day. */
  steps: z.array(templateStepSchema).max(20, "At most 20 steps."),
});

export const stepUpdateSchema = z.object({
  ownerId: z
    .string()
    .trim()
    .max(40)
    .optional()
    .transform((v) => v || null),
  dueAt: z
    .string()
    .trim()
    .optional()
    .transform((v, ctx) => {
      if (!v) return null;
      const d = new Date(`${v}T09:00:00Z`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(d.getTime())) {
        ctx.addIssue({ code: "custom", message: "Pick a date." });
        return z.NEVER;
      }
      return d;
    }),
});

export type HandoverItemView = {
  id: string;
  position: number;
  label: string;
  done: boolean;
  doneAt: string | null;
  dueAt: string | null;
  overdue: boolean;
  ownerId: string | null;
  ownerName: string | null;
};

export type HandoverView = {
  id: string;
  dealId: string;
  dealName: string;
  status: HandoverStatus;
  wonAt: string;
  liveAt: string | null;
  daysSinceWin: number;
  deliveryOwnerId: string | null;
  deliveryOwnerName: string | null;
  welcomeSentAt: string | null;
  progress: { done: number; total: number };
  items: HandoverItemView[];
  /** What the deal found out: its discovery answers. */
  requirements: { question: string; answer: string }[];
  files: number;
  contract: { id: string; title: string; status: string } | null;
};

export type AccountHandovers = {
  lifecycle: Lifecycle;
  handovers: HandoverView[];
  canEdit: boolean;
  people: { id: string; name: string }[];
  /** Contacts who can be texted a welcome. */
  contacts: { id: string; name: string }[];
};

export type MyHandoverStep = {
  id: string;
  label: string;
  dueAt: string | null;
  overdue: boolean;
  accountId: string;
  accountName: string;
  dealName: string;
};

export type HandoverTemplateView = {
  productCode: string | null;
  productName: string;
  steps: TemplateStep[];
  /** False for the built-in default nobody has saved yet. */
  saved: boolean;
};
