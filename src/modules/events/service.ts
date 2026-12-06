// events module - events and attendance (E21-13). Pure rules: when check-in is open, who a
// self check-in is, what an event's attendance adds up to and who stopped coming.

const HOUR = 60 * 60 * 1000;
/** Self check-in opens this long before the start... */
const OPENS_BEFORE = 2 * HOUR;
/** ...and closes this long after the end, or after the start when there is no end. */
const CLOSES_AFTER_END = 2 * HOUR;
const CLOSES_AFTER_START = 6 * HOUR;

/** Whether the self check-in link takes check-ins now. */
export function checkInOpen(
  event: { startsAt: Date; endsAt: Date | null },
  now: Date = new Date(),
): boolean {
  const opens = event.startsAt.getTime() - OPENS_BEFORE;
  const closes = event.endsAt
    ? event.endsAt.getTime() + CLOSES_AFTER_END
    : event.startsAt.getTime() + CLOSES_AFTER_START;
  return now.getTime() >= opens && now.getTime() <= closes;
}

/** The last nine digits of a phone number, what two numbers are compared on; null if too short. */
export function phoneKey(phone: string | null | undefined): string | null {
  const digits = (phone ?? "").replace(/\D/g, "");
  return digits.length >= 9 ? digits.slice(-9) : null;
}

const nameKey = (name: string) => name.trim().toLowerCase().replace(/\s+/g, " ");

export type Candidate = { id: string; name: string; phone: string | null; email: string | null };

/**
 * Who a self check-in is: the person with the same phone, else the one person with exactly the
 * same name. Two people with one name match neither, so nobody is checked in as someone else.
 */
export function matchAttendee(
  people: readonly Candidate[],
  given: { name: string; phone?: string | null },
): string | null {
  const key = phoneKey(given.phone);
  if (key) {
    const byPhone = people.find((p) => phoneKey(p.phone) === key);
    if (byPhone) return byPhone.id;
  }
  const named = people.filter((p) => nameKey(p.name) === nameKey(given.name));
  return named.length === 1 ? named[0]!.id : null;
}

export type AttendanceSummary = {
  registered: number;
  attended: number;
  /** Attended as a percentage of everyone on the list, rounded. */
  rate: number;
  /** Places left, or null when there is no capacity. */
  left: number | null;
};

export function attendanceSummary(
  rows: readonly { status: "REGISTERED" | "ATTENDED" }[],
  capacity: number | null,
): AttendanceSummary {
  const registered = rows.length;
  const attended = rows.filter((r) => r.status === "ATTENDED").length;
  return {
    registered,
    attended,
    rate: registered ? Math.round((attended / registered) * 100) : 0,
    left: capacity === null ? null : Math.max(0, capacity - registered),
  };
}

/**
 * Regulars who stopped coming: people at `before` or more of the earlier events who missed
 * each of the last `missed`. Events newest first. For the daily briefing (E21-05).
 */
export function lapsedAttendees(
  events: readonly { id: string; attended: readonly string[] }[],
  opts: { missed: number; before: number },
): { contactId: string; attendedBefore: number }[] {
  if (events.length < opts.missed + opts.before) return [];
  const recent = new Set(events.slice(0, opts.missed).flatMap((e) => e.attended));
  const counts = new Map<string, number>();
  for (const e of events.slice(opts.missed)) {
    for (const id of e.attended) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return [...counts]
    .filter(([id, n]) => n >= opts.before && !recent.has(id))
    .map(([contactId, attendedBefore]) => ({ contactId, attendedBefore }))
    .sort((a, b) => b.attendedBefore - a.attendedBefore);
}
