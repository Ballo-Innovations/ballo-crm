// pipeline module - nurture (E14-08): pure rules for parking a lead that is not ready to buy
// and bringing it back. A nurtured lead keeps its owner and history; it leaves the default
// list until its revisit date, or until the person writes back.

import { LeadStatus, type Prisma } from "@prisma/client";
import { z } from "zod";

import { toISODate } from "@/lib/dates";
import { zonedToUtc } from "@/modules/tasks/service";

import type { LeadSort } from "./types";

/** The statuses a lead can be parked from. Closed and machine-set statuses cannot. */
const NURTURE_FROM: readonly LeadStatus[] = [
  LeadStatus.NEW,
  LeadStatus.CONTACTED,
  LeadStatus.QUALIFIED,
  LeadStatus.DISQUALIFIED,
];

export function canNurture(status: LeadStatus): boolean {
  return NURTURE_FROM.includes(status);
}

/** A lead back from nurture has been spoken to before, so it returns as Contacted. */
export const NURTURE_RETURN_STATUS = LeadStatus.CONTACTED;

/** Revisit dates start the working day. */
const REVISIT_TIME = "09:00";
const MAX_YEARS_AHEAD = 2;

const blankToNull = (v: unknown) =>
  typeof v === "string" ? (v.trim() === "" ? null : v.trim()) : (v ?? null);

function isRealDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/**
 * The nurture form: a revisit date after today (the organisation's day, Africa/Lusaka) and an
 * optional reason. Comes out as the fields to store.
 */
export function nurtureInputSchema(now: Date = new Date()) {
  const today = toISODate(now);
  const latest = `${Number(today.slice(0, 4)) + MAX_YEARS_AHEAD}${today.slice(4)}`;
  const NEEDED = "Pick the date to come back to this lead.";
  return z
    .object({
      revisitDate: z
        .string({ error: NEEDED })
        .trim()
        .refine(isRealDate, NEEDED)
        .refine((v) => !isRealDate(v) || v > today, "Pick a date after today.")
        .refine((v) => !isRealDate(v) || v <= latest, "Pick a date within two years."),
      reason: z.preprocess(
        blankToNull,
        z.string().max(300, "Keep the reason under 300 characters.").nullable(),
      ),
    })
    .transform(({ revisitDate, reason }) => ({
      revisitAt: zonedToUtc(revisitDate, REVISIT_TIME),
      nurtureReason: reason,
    }));
}

/** Whether a nurtured lead's time has come. */
export function isRevisitDue(
  lead: { status: LeadStatus; revisitAt: Date | null },
  now: Date = new Date(),
): boolean {
  return (
    lead.status === LeadStatus.NURTURE &&
    lead.revisitAt !== null &&
    lead.revisitAt.getTime() <= now.getTime()
  );
}

/** The task a returning lead gets. */
export function revisitTaskTitle(company: string): string {
  return `Revisit ${company}`.slice(0, 140);
}

/** The date a nurture form offers first: a month from now. */
export function defaultRevisitDate(now: Date = new Date()): string {
  return toISODate(new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000));
}

/** The list's status filter: nurtured leads show only when the filter names them. */
export function statusFilter(selected: readonly LeadStatus[]): Prisma.LeadWhereInput {
  return selected.length
    ? { status: { in: [...selected] } }
    : { status: { not: LeadStatus.NURTURE } };
}

/**
 * Newest first, except the nurture view (soonest revisit first) or when a sort is chosen. Best
 * fit is the highest fit score first (unscored last). Reply first is paged in groups by
 * `listLeads`; inside a group, and anywhere else, it reads newest first.
 */
export function leadOrder(p: {
  status: readonly LeadStatus[];
  sort?: LeadSort;
}): Prisma.LeadOrderByWithRelationInput[] {
  const onlyNurture = p.status.length === 1 && p.status[0] === LeadStatus.NURTURE;
  const sort = p.sort ?? (onlyNurture ? "revisit" : undefined);
  if (sort === "fit") {
    return [{ fitScore: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }, { id: "desc" }];
  }
  if (sort !== "revisit" && sort !== "-revisit") return [{ createdAt: "desc" }, { id: "desc" }];
  return [
    { revisitAt: { sort: sort === "revisit" ? "asc" : "desc", nulls: "last" } },
    { id: "desc" },
  ];
}
