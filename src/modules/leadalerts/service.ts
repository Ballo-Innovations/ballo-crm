// leadalerts module - lead alerts and the daily review digest (E13-48).
//
// Pure business logic - no DB access, no I/O. Unit tests: `service.test.ts`.
// Who is told about a lead, whether the email goes at once or with the next quarter-hour's
// batch, and when the managers' digest is due. The bell is separate: it always shows the alert.

import { Grade, Role } from "@prisma/client";

export const ALERT_REASONS = ["NEW", "ASSIGNED", "MESSAGE"] as const;
export type AlertReason = (typeof ALERT_REASONS)[number];

export type AlertEvent = {
  reason: AlertReason;
  lead: { ownerId: string | null; grade: Grade | null };
  /** The person whose action caused it (who created or assigned the lead), or null. */
  actorId: string | null;
};

export type AlertPlan = {
  userId: string;
  /** Urgent alerts go at once; the rest wait for the quarter-hour. */
  urgent: boolean;
};

/**
 * Who is alerted about a lead: its owner, and nobody when it has none or when the owner did it
 * themselves (a lead they created or took). A GOLD lead and a customer's message are urgent.
 */
export function planAlert(event: AlertEvent): AlertPlan | null {
  const { ownerId, grade } = event.lead;
  if (!ownerId || ownerId === event.actorId) return null;
  return { userId: ownerId, urgent: event.reason === "MESSAGE" || grade === Grade.GOLD };
}

// ---------- Batching ----------

export const BATCH_MINUTES = 15;
const BATCH_MS = BATCH_MINUTES * 60_000;

/** The end of the quarter-hour an alert was queued in: when its batch goes. */
export function batchTime(queuedAt: Date): Date {
  return new Date((Math.floor(queuedAt.getTime() / BATCH_MS) + 1) * BATCH_MS);
}

export const batchDue = (queuedAt: Date, now: Date): boolean =>
  now.getTime() >= batchTime(queuedAt).getTime();

export type QueuedAlert = {
  id: string;
  userId: string;
  leadId: string;
  reason: AlertReason;
  createdAt: Date;
};

/**
 * The batches to send now: every queued alert whose quarter-hour has ended, grouped by person,
 * one line per lead (a lead that was assigned and then written on is one line, latest reason).
 */
export function dueBatches(
  queued: readonly QueuedAlert[],
  now: Date,
): { userId: string; alertIds: string[]; leads: { leadId: string; reason: AlertReason }[] }[] {
  const groups = new Map<string, QueuedAlert[]>();
  for (const a of queued) {
    if (!batchDue(a.createdAt, now)) continue;
    groups.set(a.userId, [...(groups.get(a.userId) ?? []), a]);
  }
  return [...groups.entries()].map(([userId, alerts]) => {
    const byLead = new Map<string, AlertReason>();
    for (const a of [...alerts].sort((x, y) => x.createdAt.getTime() - y.createdAt.getTime())) {
      byLead.set(a.leadId, a.reason);
    }
    return {
      userId,
      alertIds: alerts.map((a) => a.id),
      leads: [...byLead.entries()].map(([leadId, reason]) => ({ leadId, reason })),
    };
  });
}

// ---------- The emails ----------

export type AlertLead = {
  id: string;
  company: string;
  contactName: string;
  grade: Grade | null;
  reason: AlertReason;
};

const REASON_WORDS: Record<AlertReason, string> = {
  NEW: "New lead",
  ASSIGNED: "Assigned to you",
  MESSAGE: "New message",
};

const leadLine = (l: AlertLead, baseUrl: string) =>
  `${REASON_WORDS[l.reason]}: ${l.company}${l.contactName && l.contactName !== l.company ? ` (${l.contactName})` : ""}${l.grade === Grade.GOLD ? ", graded Gold" : ""}\n${baseUrl}/leads?open=${l.id}`;

export type Email = { subject: string; text: string };

/** One alert email: a single lead at once, or the quarter-hour's leads together. */
export function alertEmail(
  input: { firstName: string; organisation: string; leads: readonly AlertLead[] },
  baseUrl: string,
): Email {
  const { leads } = input;
  const one = leads.length === 1 ? leads[0]! : null;
  const subject = one
    ? one.reason === "MESSAGE"
      ? `New message from ${one.company}`
      : `${one.grade === Grade.GOLD ? "Gold lead" : "New lead"}: ${one.company}`
    : `${leads.length} leads need you`;
  return {
    subject: subject.slice(0, 120),
    text: [
      `Hello ${input.firstName},`,
      "",
      one ? "A lead of yours needs you:" : "These leads of yours need you:",
      "",
      leads.map((l) => leadLine(l, baseUrl)).join("\n\n"),
      "",
      `You get this because lead alerts are on for you at ${input.organisation}. Turn them off from the bell in BalloCRM.`,
    ].join("\n"),
  };
}

// ---------- The daily digest ----------

export const DIGEST_HOUR = 8;
/** Roles the digest goes to. */
export const DIGEST_ROLES: readonly Role[] = [Role.MANAGER, Role.ADMIN];
/** A lead nobody has answered after this long is overdue for its first response. */
export const FIRST_RESPONSE_HOURS = 24;

/** The date and hour it is in a time zone. */
export function localClock(now: Date, timeZone: string): { day: string; hour: number } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return { day: `${get("year")}-${get("month")}-${get("day")}`, hour: Number(get("hour")) };
}

/**
 * Whether the digest goes now: it is 08:00 or later in the organisation's own time, and none
 * has gone yet for that local day (`lastDay`, as "2026-12-07"). A tick that comes late still
 * sends it, once.
 */
export function digestDue(now: Date, timeZone: string, lastDay: string | null): boolean {
  const clock = localClock(now, timeZone);
  return clock.hour >= DIGEST_HOUR && lastDay !== clock.day;
}

export type DigestFacts = {
  /** Suggested leads waiting for a person to review them. */
  suggested: number;
  /** New leads with an owner and no first response after `FIRST_RESPONSE_HOURS`. */
  overdue: { company: string; ownerName: string | null; hours: number }[];
  /** Lead sources whose last run failed. */
  failedSources: string[];
};

export const digestIsEmpty = (f: DigestFacts) =>
  f.suggested === 0 && f.overdue.length === 0 && f.failedSources.length === 0;

/** Who gets the digest: active managers and admins who have not turned it off. */
export function digestRecipients<T extends { role: Role; active: boolean; leadDigest: boolean }>(
  members: readonly T[],
): T[] {
  return members.filter((m) => m.active && m.leadDigest && DIGEST_ROLES.includes(m.role));
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function digestEmail(
  input: { firstName: string; organisation: string; facts: DigestFacts },
  baseUrl: string,
): Email {
  const { facts } = input;
  const lines: string[] = [`Good morning ${input.firstName},`, ""];
  lines.push(
    facts.suggested
      ? `${count(facts.suggested, "suggested lead is", "suggested leads are")} waiting for review: ${baseUrl}/leads?view=suggested`
      : "No suggested leads are waiting for review.",
  );
  lines.push("");
  if (facts.overdue.length) {
    lines.push(
      `${count(facts.overdue.length, "lead has", "leads have")} had no first response in ${FIRST_RESPONSE_HOURS} hours:`,
    );
    for (const o of facts.overdue.slice(0, 10)) {
      lines.push(`- ${o.company}, ${o.ownerName ?? "no owner"}, waiting ${o.hours} hours`);
    }
    if (facts.overdue.length > 10) lines.push(`- and ${facts.overdue.length - 10} more`);
  } else {
    lines.push("Every new lead has had its first response.");
  }
  lines.push("");
  lines.push(
    facts.failedSources.length
      ? `${count(facts.failedSources.length, "lead source", "lead sources")} failed on the last run: ${facts.failedSources.join(", ")}. Check Settings, Lead sources.`
      : "Every lead source ran without a failure.",
  );
  lines.push(
    "",
    `You get this each morning as a manager at ${input.organisation}. Turn it off from the bell in BalloCRM.`,
  );
  return {
    subject: `Leads this morning: ${facts.suggested} to review, ${facts.overdue.length} overdue`,
    text: lines.join("\n"),
  };
}
