import { z } from "zod";

import { DEFAULT_CURRENCY, parseMoney } from "@/lib/money";

// targets module (E17-03) - sales targets per rep for a month or a quarter, and attainment.

export type PeriodKind = "MONTH" | "QUARTER";

/** A target period: [start, end) in UTC, keyed "2031-03" (a month) or "2031-Q1" (a quarter). */
export type Period = { kind: PeriodKind; key: string; label: string; start: Date; end: Date };

/**
 * Whether a rep is on course for their target, by the rule in the dashboards spec
 * ("Targets and attainment"): HIT when closed reaches the target; ON_TRACK when closed plus
 * commit reaches it; AT_RISK when only closed plus best case reaches it; BEHIND otherwise.
 */
export type TargetStatus = "NO_TARGET" | "HIT" | "ON_TRACK" | "AT_RISK" | "BEHIND";

export const TARGET_STATUS_LABEL: Record<TargetStatus, string> = {
  NO_TARGET: "No target set",
  HIT: "Target hit",
  ON_TRACK: "On track",
  AT_RISK: "At risk",
  BEHIND: "Behind",
};

/** What one rep did in a period, in ngwee. */
export type RepFigures = { closed: number; commit: number; best: number };

export type TargetFigures = RepFigures & {
  /** Null when no target is set for the period. */
  target: number | null;
  /** Closed over target, 0 to 1 and beyond; null with no target or a zero target. */
  attainment: number | null;
  /** What is left to close; 0 once the target is met; null with no target. */
  gap: number | null;
  /** Best case (open weighted value) over the gap; null with no target or nothing left. */
  coverage: number | null;
  status: TargetStatus;
};

export type TargetRow = TargetFigures & { userId: string; name: string };

/** A team's row (E18-02): its people's figures added up, nested teams included. */
export type TeamTargetRow = TargetFigures & {
  teamId: string;
  name: string;
  depth: number;
  people: number;
};

export type TargetsView = {
  period: Period;
  periods: Period[];
  rows: TargetRow[];
  /** Per team, when the organisation has teams and the user sees more than their own row. */
  teams: TeamTargetRow[];
  /** Every row added up; the target is the sum of the targets set (null when none is). */
  total: TargetFigures;
  /** MANAGER and ADMIN set targets; a REP sees their own row only. */
  canSet: boolean;
};

/** A whole count typed into a target (E21-02), or null when it is not one. */
const parseCount = (s: string): number | null =>
  /^\d[\d,]*$/.test(s) ? Number(s.replaceAll(",", "")) : null;

export const setTargetSchemaFor = (currency: string = DEFAULT_CURRENCY, counts = false) =>
  z
    .object({
      /** A rep, or (E18-02) a team: exactly one of the two. */
      userId: z.string().min(1, "Pick a rep.").optional(),
      teamId: z.string().min(1, "Pick a team.").optional(),
      period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2]|Q[1-4])$/, "Pick a month or a quarter."),
      /** In the main unit of the organisation's currency (E12-16); blank clears the target. */
      amount: z
        .string()
        .trim()
        .max(20, "That amount is too large.")
        .refine(
          (s) => s === "" || (counts ? parseCount(s) : parseMoney(s, currency)) !== null,
          counts
            ? "Enter the target as a whole number, like 40."
            : "Enter the target, like 250000.",
        )
        .transform((s) => (s === "" ? null : counts ? parseCount(s) : parseMoney(s, currency)))
        .refine((n) => n === null || n <= 100_000_000_000, "That amount is too large."),
    })
    .refine((v) => Boolean(v.userId) !== Boolean(v.teamId), {
      message: "Pick a rep.",
      path: ["userId"],
    });

export const setTargetSchema = setTargetSchemaFor();
