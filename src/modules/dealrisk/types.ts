// dealrisk module - forms and views (E16-06).

import { z } from "zod";

import type { RepFlags, RiskKey } from "./service";

export const dismissSchema = z.object({
  id: z.string().min(1).max(40),
  reason: z
    .string({ error: "Say why this flag does not apply." })
    .trim()
    .min(3, "Say why this flag does not apply.")
    .max(200, "Keep the reason under 200 characters."),
});

export type RiskFlagRow = {
  id: string;
  rule: RiskKey;
  label: string;
  title: string;
  body: string;
  /** The words that caused it. */
  quote: string | null;
  createdAt: string;
  dismissed: boolean;
  dismissedReason: string | null;
  dismissedAt: string | null;
  dismissedBy: string | null;
};

export type DealRiskView = { canDismiss: boolean; flags: RiskFlagRow[] };

export type RiskByRepView = { reps: RepFlags[]; total: number };
