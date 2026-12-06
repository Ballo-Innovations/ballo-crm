import { z } from "zod";

import { toMinorUnits } from "./money";

/**
 * What a deal counts (E21-02). Without a unit a deal's value is money in minor units of the
 * organisation's currency; with one it is a whole count in the organisation's own word
 * ("Members", "Enrolments"). Pure and client-safe.
 */
export type GoalUnit = { one: string; many: string };

const unitWord = z
  .string()
  .trim()
  .min(1, "Enter a word.")
  .max(30, "Keep it under 30 characters.")
  .regex(/^[\p{L}][\p{L} &'/-]*$/u, "Use letters, spaces, & ' / or -.");

export const goalUnitSchema = z.object({ one: unitWord, many: unitWord });

/** The unit stored on an organisation, or undefined (money) when either word is missing. */
export function goalUnitOf(row: {
  goalUnitOne?: string | null;
  goalUnitMany?: string | null;
}): GoalUnit | undefined {
  const parsed = goalUnitSchema.safeParse({ one: row.goalUnitOne, many: row.goalUnitMany });
  return parsed.success ? parsed.data : undefined;
}

/** A typed value as stored: a whole count, or money in minor units. */
export function valueToStored(
  typed: number,
  locale: { currency: string; unit?: GoalUnit },
): number {
  return locale.unit ? Math.max(0, Math.round(typed)) : toMinorUnits(typed, locale.currency);
}

/** A count with its word: "1 member", "1,200 members", "1.5k members" when compact. */
export function formatCount(n: number, unit: GoalUnit, opts: { compact?: boolean } = {}): string {
  const word = (n === 1 ? unit.one : unit.many).toLowerCase();
  const shown =
    opts.compact && Math.abs(n) >= 1000
      ? new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 })
          .format(n)
          .toLowerCase()
      : n.toLocaleString("en-US");
  return `${shown} ${word}`;
}
