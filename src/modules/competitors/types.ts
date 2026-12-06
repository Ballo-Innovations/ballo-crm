// competitors module - forms and views (E15-07).

import type { Role } from "@prisma/client";
import { z } from "zod";

import type { CompetitorWinRate, HeadToHead } from "./service";

/** Who keeps the competitor list and its battlecards; everyone reads them. */
export const COMPETITOR_EDITORS: readonly Role[] = ["ADMIN", "MANAGER"];

const text = (max: number) =>
  z.string().trim().max(max, `Keep it under ${max} characters.`).optional().default("");

export const competitorInputSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Name the competitor.")
    .max(80, "Keep the name under 80 characters."),
  strengths: text(2000),
  weaknesses: text(2000),
  positioning: text(2000),
  questions: text(2000),
});
export type CompetitorInput = z.input<typeof competitorInputSchema>;

export const dealCompetitorsSchema = z.object({
  competitorIds: z.array(z.string().trim().min(1).max(40)).max(10, "Name up to 10 competitors."),
});

export type Battlecard = {
  id: string;
  name: string;
  strengths: string;
  weaknesses: string;
  positioning: string;
  questions: string;
  active: boolean;
  /** Open deals naming it now. */
  openDeals: number;
  updatedAt: string;
};

export type DealCompetitors = {
  named: Battlecard[];
  /** Active competitors not yet named on the deal. */
  options: { id: string; name: string }[];
  canEdit: boolean;
};

export type WinRatesView = {
  fromIso: string;
  toIso: string;
  rows: CompetitorWinRate[];
  /** Closed deals in the range, with or without competitors. */
  closed: number;
};

/** Head to head on the top competitor (Insights tab). */
export type HeadToHeadView = HeadToHead & {
  id: string;
  name: string;
  fromIso: string;
  toIso: string;
};
