// engagement module - Engagement events (DC tours, demos, events) and the unified timeline.
// Owner: Dev C | Epic: E3 (docs/04-delivery/03-tickets.csv)
//
// Pure business logic - no DB access, no I/O. Unit tests live next to this file
// (`service.test.ts`).

import type { EngagementType } from "@prisma/client";

import {
  ENGAGEMENT_PAGE_SIZE,
  LOGGABLE_TYPES,
  type EngagementListParams,
  type LoggableType,
} from "./types";

// ---------- Engagement score (scoring spec, "Engagement score e") ----------

/**
 * What each event adds to the account engagement score, per
 * docs/01-product/02-scoring-and-grading-spec.md: DC tour 25, Demo 20, Event 10, Meeting 8,
 * Email replied 3 (an inbound email, EMAIL_IN). Every other type adds nothing.
 */
export const ENGAGEMENT_WEIGHTS: Record<EngagementType, number> = {
  DC_TOUR: 25,
  DEMO: 20,
  EVENT: 10,
  MEETING: 8,
  EMAIL_IN: 3,
  CALL: 0,
  EMAIL_OUT: 0,
  SMS: 0,
  NOTE: 0,
};

/** Only events from the last 90 days count. */
export const ENGAGEMENT_WINDOW_DAYS = 90;
/** The score never goes above 100. */
export const ENGAGEMENT_CAP = 100;

const DAY_MS = 86_400_000;

export function engagementWeight(type: EngagementType): number {
  return ENGAGEMENT_WEIGHTS[type];
}

/** The oldest moment that still counts: `now` minus 90 days. */
export function engagementWindowStart(now: Date): Date {
  return new Date(now.getTime() - ENGAGEMENT_WINDOW_DAYS * DAY_MS);
}

export type ScoredEvent = { type: EngagementType; occurredAt: Date };

/**
 * Account engagement score: the sum of the weights of its events in the last 90 days (from the
 * window start up to `now`, both included), capped at 100. Future-dated events do not count yet.
 * The same rule feeds the opportunity score (`e` in the spec), so callers pass their own `now`.
 */
export function accountEngagementScore(events: readonly ScoredEvent[], now: Date): number {
  const from = engagementWindowStart(now).getTime();
  const to = now.getTime();
  let sum = 0;
  for (const e of events) {
    const at = e.occurredAt.getTime();
    if (at >= from && at <= to) sum += engagementWeight(e.type);
  }
  return Math.min(sum, ENGAGEMENT_CAP);
}

// ---------- Logging (E3-01) ----------

export function isLoggableType(type: string): type is LoggableType {
  return (LOGGABLE_TYPES as readonly string[]).includes(type);
}

const LUSAKA_OFFSET_MS = 2 * 60 * 60 * 1000; // CAT, UTC+2, no daylight saving

/** The calendar date in Lusaka ("2026-11-30") for an instant. */
export function lusakaDate(at: Date): string {
  return new Date(at.getTime() + LUSAKA_OFFSET_MS).toISOString().slice(0, 10);
}

/**
 * When an event logged for a calendar date (picked in Lusaka) happened, stored in UTC. Today
 * means now, so it counts at once; an earlier day means noon Lusaka on that day. Null for a
 * date that is not real or is in the future (the form logs what already happened).
 */
export function occurredAtFromDate(date: string, now: Date): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const noonUtc = new Date(`${date}T12:00:00.000Z`);
  if (Number.isNaN(noonUtc.getTime()) || noonUtc.toISOString().slice(0, 10) !== date) return null;
  const today = lusakaDate(now);
  if (date === today) return now;
  if (date > today) return null;
  return new Date(noonUtc.getTime() - LUSAKA_OFFSET_MS);
}

// ---------- The /engagement list ----------

type Raw = Record<string, string | string[] | undefined>;

function first(v: string | string[] | undefined): string | undefined {
  return Array.isArray(v) ? v[0] : v;
}

function positiveInt(v: string | undefined, fallback: number): number {
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 ? n : fallback;
}

/** `?q&types&page` from the URL: unknown types dropped, each type once. */
export function parseEngagementListParams(raw: Raw): EngagementListParams {
  const types = (Array.isArray(raw.types) ? raw.types : [raw.types ?? ""])
    .flatMap((v) => v.split(","))
    .map((v) => v.trim())
    .filter((v): v is EngagementType => v in ENGAGEMENT_WEIGHTS);
  return {
    q: (first(raw.q) ?? "").trim().slice(0, 100),
    types: [...new Set(types)],
    page: positiveInt(first(raw.page), 1),
  };
}

export function engagementListToQuery(p: EngagementListParams): Record<string, string> {
  const out: Record<string, string> = {};
  if (p.q) out.q = p.q;
  if (p.types.length) out.types = p.types.join(",");
  if (p.page !== 1) out.page = String(p.page);
  return out;
}

export function pageCount(total: number, pageSize = ENGAGEMENT_PAGE_SIZE): number {
  return Math.max(1, Math.ceil(total / pageSize));
}
