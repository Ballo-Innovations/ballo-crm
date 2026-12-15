// answers module - product answers from the knowledge base (E16-02): shapes.

import type { Role } from "@prisma/client";
import { z } from "zod";

import type { AnswerSource } from "./service";

/** Who closes a knowledge gap: the people who write the knowledge base. */
export const GAP_EDITORS: readonly Role[] = ["ADMIN", "MANAGER"];

/** Where a question was asked. A lead's channel is stored in lower case. */
export type AskChannel = "chat" | "draft" | (string & {});

export type ProductAnswer = {
  /** False when the knowledge base has nothing: the text then says who to ask. */
  found: boolean;
  text: string;
  sources: AnswerSource[];
  /** True when Brutus worded it; false when the passages are shown as written. */
  ai: boolean;
};

export type GapRow = {
  id: string;
  question: string;
  channel: string;
  askedBy: string | null;
  timesAsked: number;
  lastAskedAt: string;
  resolvedAt: string | null;
  resolvedBy: string | null;
};

export type GapsView = { open: GapRow[]; closed: GapRow[]; canEdit: boolean };

export const gapIdSchema = z.object({ id: z.string().min(1).max(64) });
