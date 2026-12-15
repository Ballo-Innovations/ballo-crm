// inbox module - the shared inbox's rules (E14-09, E21-11).
//
// Pure business logic - no DB access, no I/O. Unit tests: `service.test.ts`.
// A conversation's status, how long a customer has been waiting, who may take it, who else is
// writing a reply, and each rep's response times.

import { Role } from "@prisma/client";

export type Direction = "in" | "out";

// ---------- Status ----------

export const INBOX_STATUSES = ["OPEN", "WAITING", "CLOSED"] as const;
export type InboxStatus = (typeof INBOX_STATUSES)[number];

export const STATUS_LABEL: Record<InboxStatus, string> = {
  OPEN: "Open",
  WAITING: "Waiting",
  CLOSED: "Closed",
};

/**
 * Where a conversation stands. Closed while nothing has been said since it was closed; any
 * later message reopens it. Otherwise open when the customer spoke last (it needs a reply) and
 * waiting when we did (the customer's turn).
 */
export function threadStatus(t: {
  lastAt: Date;
  lastDirection: Direction;
  closedAt: Date | null;
}): InboxStatus {
  if (t.closedAt && t.closedAt.getTime() >= t.lastAt.getTime()) return "CLOSED";
  return t.lastDirection === "in" ? "OPEN" : "WAITING";
}

// ---------- Timers ----------

/**
 * When the customer's unanswered message arrived: the first message from them since our last
 * reply. Null when we spoke last or nothing has been said.
 */
export function waitingSince(messages: readonly { direction: Direction; at: Date }[]): Date | null {
  const sorted = [...messages].sort((a, b) => a.at.getTime() - b.at.getTime());
  let since: Date | null = null;
  for (const m of sorted) {
    if (m.direction === "out") since = null;
    else if (!since) since = m.at;
  }
  return since;
}

export const DEFAULT_RESPONSE_MINUTES = 60;
export const MIN_RESPONSE_MINUTES = 5;
export const MAX_RESPONSE_MINUTES = 7 * 24 * 60;

/** Overdue once the customer has waited longer than the organisation's response time. */
export function isOverdue(since: Date | null, now: Date, responseMinutes: number): boolean {
  return since !== null && now.getTime() - since.getTime() > responseMinutes * 60_000;
}

/** "under a minute", "12 min", "3 h", "2 d": how long, at a glance. */
export function durationLabel(ms: number): string {
  const minutes = Math.floor(Math.max(0, ms) / 60_000);
  if (minutes < 1) return "under a minute";
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} h`;
  return `${Math.floor(hours / 24)} d`;
}

// ---------- Views ----------

export const INBOX_VIEWS = ["all", "mine", "unassigned", "team"] as const;
export type InboxView = (typeof INBOX_VIEWS)[number];

export const VIEW_LABEL: Record<InboxView, string> = {
  all: "All",
  mine: "Mine",
  unassigned: "Unassigned",
  team: "Team",
};

/**
 * Whether a conversation belongs in a view. Team is the conversations held by the people the
 * viewer shares a team with (themselves included); `teamUserIds` is that list.
 */
export function inView(
  view: InboxView,
  thread: { assigneeId: string | null },
  viewer: { id: string },
  teamUserIds: ReadonlySet<string>,
): boolean {
  if (view === "mine") return thread.assigneeId === viewer.id;
  if (view === "unassigned") return thread.assigneeId === null;
  if (view === "team") return thread.assigneeId !== null && teamUserIds.has(thread.assigneeId);
  return true;
}

// ---------- Who may take a conversation ----------

const ASSIGNER_ROLES: readonly Role[] = [Role.MANAGER, Role.ADMIN];

/** Managers and admins give a conversation to anyone, or take it back. */
export const canAssign = (role: Role): boolean => ASSIGNER_ROLES.includes(role);

export type ClaimCheck = { ok: true } | { ok: false; reason: "TAKEN" };

/**
 * Whether this person may take the conversation for themselves: it has no owner, it is already
 * theirs, or they are a manager or admin. Someone else's is not taken from under them.
 */
export function checkClaim(
  thread: { assigneeId: string | null },
  viewer: { id: string; role: Role },
): ClaimCheck {
  if (thread.assigneeId === null || thread.assigneeId === viewer.id || canAssign(viewer.role)) {
    return { ok: true };
  }
  return { ok: false, reason: "TAKEN" };
}

/** Whether this person may let go of the conversation: their own, or any for a manager. */
export const mayRelease = (
  thread: { assigneeId: string | null },
  viewer: { id: string; role: Role },
): boolean => thread.assigneeId === viewer.id || canAssign(viewer.role);

// ---------- Presence ----------

/** The page says "still writing" this often, and a mark older than the window has lapsed. */
export const PRESENCE_POLL_MS = 8_000;
export const PRESENCE_WINDOW_MS = 25_000;

/** The other person writing a reply in this conversation right now, if any. */
export function otherReplying(
  thread: { replyingById: string | null; replyingAt: Date | null },
  viewerId: string,
  now: Date,
): string | null {
  if (!thread.replyingById || !thread.replyingAt) return null;
  if (thread.replyingById === viewerId) return null;
  if (now.getTime() - thread.replyingAt.getTime() > PRESENCE_WINDOW_MS) return null;
  return thread.replyingById;
}

// ---------- Response times ----------

export type TimedMessage = { direction: Direction; at: Date; byId: string | null };

export type ResponseSample = {
  repId: string;
  /** When the customer's message arrived. */
  askedAt: Date;
  ms: number;
  /** The answer to the first message this customer ever sent. */
  first: boolean;
};

/**
 * One conversation's answered waits: each time the customer wrote after we had spoken (or to
 * start with), and the reply that ended the wait, credited to the person who sent it. A wait
 * that is still open, or ended by an automatic reply with no sender, is not a sample.
 */
export function responseSamples(messages: readonly TimedMessage[]): ResponseSample[] {
  const sorted = [...messages].sort((a, b) => a.at.getTime() - b.at.getTime());
  const out: ResponseSample[] = [];
  let since: Date | null = null;
  let answered = 0;
  for (const m of sorted) {
    if (m.direction === "in") {
      since ??= m.at;
      continue;
    }
    if (!since) continue;
    if (m.byId) {
      out.push({
        repId: m.byId,
        askedAt: since,
        ms: m.at.getTime() - since.getTime(),
        first: answered === 0,
      });
    }
    answered += 1;
    since = null;
  }
  return out;
}

/** The middle value; the mean of the two middle values for an even count. Null for none. */
export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : Math.round((s[mid - 1]! + s[mid]!) / 2);
}

export type RepResponse = {
  repId: string;
  replies: number;
  firstResponses: number;
  /** Median time to answer a customer's first ever message, in milliseconds. */
  firstMedianMs: number | null;
  /** Median time to answer any message, in milliseconds. */
  replyMedianMs: number | null;
};

/** Per rep: the medians over the samples whose question arrived in the range, busiest first. */
export function responseStats(
  samples: readonly ResponseSample[],
  range: { from: Date; to: Date },
): RepResponse[] {
  const byRep = new Map<string, ResponseSample[]>();
  for (const s of samples) {
    const t = s.askedAt.getTime();
    if (t < range.from.getTime() || t >= range.to.getTime()) continue;
    byRep.set(s.repId, [...(byRep.get(s.repId) ?? []), s]);
  }
  return [...byRep.entries()]
    .map(([repId, list]) => {
      const firsts = list.filter((s) => s.first);
      return {
        repId,
        replies: list.length,
        firstResponses: firsts.length,
        firstMedianMs: median(firsts.map((s) => s.ms)),
        replyMedianMs: median(list.map((s) => s.ms)),
      };
    })
    .sort((a, b) => b.replies - a.replies || a.repId.localeCompare(b.repId));
}

/** A date range from "2026-12-01" and "2026-12-14" (both days included), in UTC. */
export function rangeOf(
  from: string | null | undefined,
  to: string | null | undefined,
  now: Date,
): { from: Date; to: Date; fromDay: string; toDay: string } {
  const day = /^\d{4}-\d{2}-\d{2}$/;
  const parse = (v: string | null | undefined) => {
    if (!v || !day.test(v)) return null;
    const d = new Date(`${v}T00:00:00Z`);
    return Number.isNaN(d.getTime()) ? null : d;
  };
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  let end = parse(to) ?? today;
  let start = parse(from) ?? new Date(end.getTime() - 29 * 86_400_000);
  if (start.getTime() > end.getTime()) [start, end] = [end, start];
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  return {
    from: start,
    to: new Date(end.getTime() + 86_400_000),
    fromDay: iso(start),
    toDay: iso(end),
  };
}
