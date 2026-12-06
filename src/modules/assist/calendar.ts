// assist module - calendar events for the Log engagement form's drafts (design system, "AI input
// modes on forms": Drafted from email and calendar). Pure: an iCalendar (.ics) text -> events,
// and an event -> the form's values when it is with a customer. No dependency: the format's
// lines, unfolding, escapes and dates are read here.

export type CalendarEvent = {
  uid: string;
  summary: string;
  description: string;
  location: string;
  start: Date;
  end: Date;
  /** Attendee and organiser email addresses, lower case. */
  emails: string[];
  cancelled: boolean;
};

const MAX_EVENTS = 2000;

/** Folded lines joined: a line starting with a space or tab continues the one before. */
function unfold(ics: string): string[] {
  return ics
    .replace(/\r\n/g, "\n")
    .replace(/\n[ \t]/g, "")
    .split("\n");
}

function unescape(v: string): string {
  return v
    .replace(/\\n/gi, "\n")
    .replace(/\\([,;\\])/g, "$1")
    .trim();
}

/**
 * "20261204T090000Z", "20261204T090000" (floating, read as Africa/Lusaka, UTC+2, which has no
 * daylight saving) or "20261204" (all day). Null when it is not a date.
 */
export function icsDate(value: string, tzid?: string): Date | null {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(value.trim());
  if (!m) return null;
  const [, y, mo, d, h = "00", mi = "00", s = "00", z] = m;
  const utc = Date.UTC(+y!, +mo! - 1, +d!, +h, +mi, +s);
  if (z || !m[4]) return new Date(utc);
  // Local time: Lusaka and Harare are UTC+2; other zones are read as Lusaka too (good enough to
  // find the day, which is what the form keeps).
  void tzid;
  return new Date(utc - 2 * 3_600_000);
}

export function parseIcs(ics: string): CalendarEvent[] {
  const events: CalendarEvent[] = [];
  let cur: (Partial<CalendarEvent> & { emails?: string[] }) | null = null;
  for (const line of unfold(ics)) {
    if (line === "BEGIN:VEVENT") {
      cur = { emails: [] };
      continue;
    }
    if (line === "END:VEVENT") {
      if (cur?.start) {
        events.push({
          uid: cur.uid ?? `${cur.start.toISOString()}-${cur.summary ?? ""}`,
          summary: cur.summary ?? "",
          description: cur.description ?? "",
          location: cur.location ?? "",
          start: cur.start,
          end: cur.end ?? cur.start,
          emails: [...new Set(cur.emails)],
          cancelled: cur.cancelled ?? false,
        });
        if (events.length >= MAX_EVENTS) break;
      }
      cur = null;
      continue;
    }
    if (!cur) continue;
    const colon = line.indexOf(":");
    if (colon < 0) continue;
    const [name, ...params] = line.slice(0, colon).split(";");
    const value = line.slice(colon + 1);
    const tzid = params.find((p) => p.startsWith("TZID="))?.slice(5);
    switch (name!.toUpperCase()) {
      case "UID":
        cur.uid = value.trim();
        break;
      case "SUMMARY":
        cur.summary = unescape(value);
        break;
      case "DESCRIPTION":
        cur.description = unescape(value).slice(0, 2000);
        break;
      case "LOCATION":
        cur.location = unescape(value);
        break;
      case "DTSTART":
        cur.start = icsDate(value, tzid) ?? undefined;
        break;
      case "DTEND":
        cur.end = icsDate(value, tzid) ?? undefined;
        break;
      case "STATUS":
        cur.cancelled = value.trim().toUpperCase() === "CANCELLED";
        break;
      case "ATTENDEE":
      case "ORGANIZER": {
        const email = /mailto:([^\s;]+)/i.exec(value)?.[1];
        if (email) cur.emails!.push(email.toLowerCase());
        break;
      }
    }
  }
  return events;
}

export type CalendarAccount = {
  id: string;
  name: string;
  website: string | null;
  contacts: { id: string; name: string; email: string | null }[];
  opportunities: { id: string; name: string }[];
};

const domainOf = (s: string | null) =>
  (s ?? "")
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .split(/[/@]/)
    .filter(Boolean)
    .at(-1) ?? "";

const words = (s: string) =>
  s
    .toLowerCase()
    .replace(/\b(ltd|limited|plc|inc|llc|zambia|group|company|co)\b/g, " ")
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** The account an event is with: an attendee who is its contact, its email domain, or its name. */
export function accountForEvent(
  e: CalendarEvent,
  accounts: CalendarAccount[],
): {
  account: CalendarAccount;
  contactId: string | null;
} | null {
  for (const a of accounts) {
    const c = a.contacts.find((x) => x.email && e.emails.includes(x.email.toLowerCase()));
    if (c) return { account: a, contactId: c.id };
  }
  for (const a of accounts) {
    const d = domainOf(a.website);
    if (d && d.includes(".") && e.emails.some((m) => m.endsWith(`@${d}`)))
      return { account: a, contactId: null };
  }
  const text = ` ${words(`${e.summary} ${e.location} ${e.description}`)} `;
  const named = accounts
    .map((a) => ({ a, n: words(a.name) }))
    .filter(({ n }) => n.length >= 4 && text.includes(` ${n} `))
    .sort((x, y) => y.n.length - x.n.length)[0];
  return named ? { account: named.a, contactId: null } : null;
}

const TYPE_WORDS: [string, RegExp][] = [
  ["DEMO", /\b(demo|demonstration|walkthrough|walk-through)\b/i],
  ["DC_TOUR", /\b(data ?cent(er|re) (tour|visit)|dc tour|site tour)\b/i],
  ["EVENT", /\b(event|expo|conference|summit|breakfast|launch|workshop|seminar)\b/i],
];

/** The Log engagement form's values for an event with an account. */
export function eventValues(
  e: CalendarEvent,
  match: { account: CalendarAccount; contactId: string | null },
): Record<string, string> {
  const text = `${e.summary} ${e.description}`;
  const type = TYPE_WORDS.find(([, re]) => re.test(text))?.[0] ?? "MEETING";
  const deal = match.account.opportunities.find(
    (o) => o.name.length >= 4 && text.toLowerCase().includes(o.name.toLowerCase()),
  );
  // The day in Lusaka (UTC+2), which is what the form keeps.
  const day = new Date(e.start.getTime() + 2 * 3_600_000).toISOString().slice(0, 10);
  return {
    type,
    accountId: match.account.id,
    ...(match.contactId ? { contactId: match.contactId } : {}),
    ...(deal ? { opportunityId: deal.id } : {}),
    date: day,
    title: (e.summary || "Meeting").slice(0, 160),
    ...(e.description ? { body: e.description.slice(0, 1000) } : {}),
  };
}
