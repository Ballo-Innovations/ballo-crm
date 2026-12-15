// offline module - pure rules (E21-19): which records are kept for offline reading, how they
// read with no signal, and what happens to each queued item when the signal is back.

import {
  MAX_RECENT,
  RECORD_TYPES,
  type OfflineBriefingItem,
  type OfflineEvent,
  type OfflineFact,
  type OfflinePerson,
  type OfflineRecord,
  type OfflineTask,
  type QueuedItem,
  type RecordRef,
  type RecordType,
  type SyncResult,
  type SyncStatus,
} from "./types";

const DAY = 86_400_000;
const HOUR = 3_600_000;

// ---------- Recently opened records ----------

/** The list page each record type opens on, and the type each page opens. */
const PAGE: Record<RecordType, string> = {
  account: "/accounts",
  lead: "/leads",
  opportunity: "/pipeline",
};

export function recordHref(ref: RecordRef): string {
  return `${PAGE[ref.type]}?open=${encodeURIComponent(ref.id)}`;
}

/**
 * The record a page address opens: `/accounts?open=<id>` is an account. Null for any other
 * page, and for the forms that share the parameter ("new", "new-person").
 */
export function refFromLocation(pathname: string, open: string | null): RecordRef | null {
  if (!open || open === "new" || open.startsWith("new-")) return null;
  const type = RECORD_TYPES.find((t) => PAGE[t] === pathname);
  return type ? { type, id: open } : null;
}

const isType = (value: string): value is RecordType =>
  (RECORD_TYPES as readonly string[]).includes(value);

/** "account:a1,lead:l2" as refs: known types only, each record once, at most MAX_RECENT. */
export function parseRecent(raw: string | null | undefined): RecordRef[] {
  const out: RecordRef[] = [];
  for (const part of (raw ?? "").split(",")) {
    const at = part.indexOf(":");
    const type = part.slice(0, at).trim();
    const id = part.slice(at + 1).trim();
    if (at < 1 || !isType(type) || !id || id.length > 64) continue;
    if (out.some((r) => r.type === type && r.id === id)) continue;
    out.push({ type, id });
    if (out.length === MAX_RECENT) break;
  }
  return out;
}

export function formatRecent(refs: readonly RecordRef[]): string {
  return refs.map((r) => `${r.type}:${r.id}`).join(",");
}

/** The list with this record opened last: it moves to the front, the oldest falls off. */
export function pushRecent(refs: readonly RecordRef[], opened: RecordRef): RecordRef[] {
  const rest = refs.filter((r) => !(r.type === opened.type && r.id === opened.id));
  return [opened, ...rest].slice(0, MAX_RECENT);
}

// ---------- How a record reads offline ----------

const facts = (rows: [string, string | null | undefined][]): OfflineFact[] =>
  rows.flatMap(([label, value]) => (value ? [{ label, value }] : []));

type Words = { account: string; lead: string; deal: string };

export function accountRecord(
  a: {
    id: string;
    name: string;
    city: string | null;
    sectorName: string;
    owner: string;
    openDeals: number;
    pipelineLabel: string;
  },
  people: readonly { id: string; firstName: string; lastName: string; phone: string | null }[],
  words: Words,
): OfflineRecord {
  const ref: RecordRef = { type: "account", id: a.id };
  return {
    ref,
    title: a.name,
    subtitle: [words.account, a.city].filter(Boolean).join(" · "),
    facts: facts([
      ["Sector", a.sectorName],
      ["Owner", a.owner],
      ["Open", a.openDeals ? `${a.openDeals} (${a.pipelineLabel})` : null],
    ]),
    people: people.map(personOf),
    accountId: a.id,
    notes: null,
    href: recordHref(ref),
  };
}

function personOf(p: {
  id: string;
  firstName: string;
  lastName: string;
  phone: string | null;
}): OfflinePerson {
  return { id: p.id, name: `${p.firstName} ${p.lastName}`.trim(), phone: p.phone };
}

export function leadRecord(
  l: {
    id: string;
    company: string;
    contactName: string;
    email: string | null;
    phone: string | null;
    source: string | null;
    owner: string | null;
    notes: string | null;
  },
  statusLabel: string,
  words: Words,
): OfflineRecord {
  const ref: RecordRef = { type: "lead", id: l.id };
  return {
    ref,
    title: l.company || l.contactName,
    subtitle: [words.lead, statusLabel].filter(Boolean).join(" · "),
    facts: facts([
      ["Contact", l.company ? l.contactName : null],
      ["Phone", l.phone],
      ["Email", l.email],
      ["Source", l.source],
      ["Owner", l.owner],
    ]),
    people: [],
    accountId: null,
    notes: l.notes,
    href: recordHref(ref),
  };
}

export function opportunityRecord(
  o: {
    id: string;
    name: string;
    account: { id: string; name: string };
    owner: string;
    contacts: readonly { id: string; name: string }[];
  },
  labels: { stage: string; value: string; closes: string },
  words: Words,
): OfflineRecord {
  const ref: RecordRef = { type: "opportunity", id: o.id };
  return {
    ref,
    title: o.name,
    subtitle: [words.deal, o.account.name].filter(Boolean).join(" · "),
    facts: facts([
      ["Stage", labels.stage],
      ["Value", labels.value],
      ["Closes", labels.closes],
      ["Owner", o.owner],
    ]),
    people: o.contacts.map((c) => ({ id: c.id, name: c.name, phone: null })),
    accountId: o.account.id,
    notes: null,
    href: recordHref(ref),
  };
}

// ---------- Today ----------

/** Today's tasks and the overdue ones, overdue first: what a field worker has to do. */
export function offlineTasks(
  buckets: {
    overdue: readonly TaskLike[];
    today: readonly TaskLike[];
  },
  dueLabel: (iso: string) => string,
): OfflineTask[] {
  const row = (t: TaskLike, overdue: boolean): OfflineTask => ({
    id: t.id,
    title: t.title,
    due: dueLabel(t.dueAt),
    overdue,
    about: t.subject.label,
  });
  return [...buckets.overdue.map((t) => row(t, true)), ...buckets.today.map((t) => row(t, false))];
}

type TaskLike = { id: string; title: string; dueAt: string; subject: { label: string } };

export function offlineBriefing(
  items: readonly { key: string; name: string; detail: string; reason: string }[],
): OfflineBriefingItem[] {
  return items.map(({ key, name, detail, reason }) => ({ key, name, detail, reason }));
}

/** How far ahead an event's list is kept: today's and tomorrow's. */
export const EVENT_WINDOW_HOURS = 36;

/** The events whose lists are worth keeping: started lately or starting within the window. */
export function eventsSoon<E extends { startsAt: Date }>(
  events: readonly E[],
  now: Date,
  max = 3,
): E[] {
  const until = now.getTime() + EVENT_WINDOW_HOURS * HOUR;
  return events
    .filter((e) => e.startsAt.getTime() <= until)
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())
    .slice(0, max);
}

/** An event's list for offline check-in: the people on it who are known contacts. */
export function offlineEvent(
  e: {
    id: string;
    title: string;
    place: string | null;
    attendees: readonly { contactId: string | null; name: string; status: string }[];
  },
  when: string,
): OfflineEvent {
  return {
    id: e.id,
    title: e.title,
    when,
    place: e.place,
    attendees: e.attendees.flatMap((a) =>
      a.contactId
        ? [{ contactId: a.contactId, name: a.name, attended: a.status === "ATTENDED" }]
        : [],
    ),
  };
}

// ---------- Sending the queue ----------

/**
 * When a queued check-in happened: the time on the device, unless that is in the future or more
 * than a week old (a wrong clock), in which case it is when the server heard of it.
 */
export function happenedAt(queuedAt: Date, now: Date): Date {
  const t = queuedAt.getTime();
  if (Number.isNaN(t) || t > now.getTime() + 5 * 60_000 || t < now.getTime() - 7 * DAY) return now;
  return queuedAt;
}

/** A note's title on the timeline: its first line, cut at a word. */
export function noteTitle(text: string, max = 60): string {
  const line = text.trim().split(/\r?\n/)[0]!.trim();
  if (line.length <= max) return line;
  const cut = line.slice(0, max - 1);
  const at = cut.lastIndexOf(" ");
  return `${(at > max / 2 ? cut.slice(0, at) : cut).trimEnd()}…`;
}

const same = (a: string | null | undefined, b: string | null | undefined) =>
  (a ?? "").trim() === (b ?? "").trim();

/** True when a lead's notes are no longer what the offline note was written against. */
export function notesChanged(base: string | null, current: string | null): boolean {
  return !same(base, current);
}

/** The most a lead's notes hold (the lead form's own limit). */
export const MAX_LEAD_NOTES = 2000;

/** A lead's notes with one more note under them, or null when they would not fit. */
export function appendNote(current: string | null, text: string, stamp: string): string | null {
  const added = `${stamp}: ${text.trim()}`;
  const next = current?.trim() ? `${current.trim()}\n\n${added}` : added;
  return next.length > MAX_LEAD_NOTES ? null : next;
}

/** What a failed write means for the queue, by the error's code. */
export function statusForError(code: string): SyncStatus | "RETRY" {
  if (code === "NOT_FOUND" || code === "CONFLICT") return "CONFLICT";
  if (code === "VALIDATION" || code === "FORBIDDEN") return "REJECTED";
  // Not signed in, rate limited or a server fault: nothing is wrong with the item itself.
  return "RETRY";
}

// ---------- The queue on the device ----------

export type QueueEntry = {
  item: QueuedItem;
  /** What the person sees: "Meeting with Chongwe Farms". */
  label: string;
  state: "PENDING" | "CONFLICT" | "REJECTED";
  message: string | null;
  /** A lead note's conflict: the notes as they are now. */
  current?: string | null;
};

/** The items to send now: the ones not yet answered. */
export function pendingItems(queue: readonly QueueEntry[]): QueuedItem[] {
  return queue.filter((e) => e.state === "PENDING").map((e) => e.item);
}

/**
 * The queue after the server answered: what was written leaves it, a conflict or a refusal
 * stays with the server's words, and anything unanswered waits for the next try.
 */
export function applyResults(
  queue: readonly QueueEntry[],
  results: readonly SyncResult[],
): QueueEntry[] {
  const byId = new Map(results.map((r) => [r.clientId, r]));
  return queue.flatMap((entry) => {
    const r = byId.get(entry.item.clientId);
    if (!r) return [entry];
    if (r.status === "SYNCED") return [];
    return [{ ...entry, state: r.status, message: r.message, current: r.current ?? null }];
  });
}

/**
 * Resolving a lead note's conflict by keeping both: the same note, sent again as a new item
 * that is added under the notes as they are now.
 */
export function keepBoth(entry: QueueEntry, clientId: string): QueueEntry {
  if (entry.item.kind !== "NOTE") return entry;
  return {
    ...entry,
    item: {
      ...entry.item,
      clientId,
      payload: { ...entry.item.payload, base: entry.current ?? null, keepBoth: true },
    },
    state: "PENDING",
    message: null,
    current: null,
  };
}

export function queueCounts(queue: readonly QueueEntry[]) {
  return {
    waiting: queue.filter((e) => e.state === "PENDING").length,
    attention: queue.filter((e) => e.state !== "PENDING").length,
  };
}

/** An offline check-in shows at once on the kept list, before it is sent. */
export function markAttended(
  events: readonly OfflineEvent[],
  eventId: string,
  contactId: string,
): OfflineEvent[] {
  return events.map((e) =>
    e.id !== eventId
      ? e
      : {
          ...e,
          attendees: e.attendees.map((a) =>
            a.contactId === contactId ? { ...a, attended: true } : a,
          ),
        },
  );
}
