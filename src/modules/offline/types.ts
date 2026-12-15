// offline module - types (E21-19). The installed app keeps a copy of what a field worker needs
// (today's tasks, the briefing, the records they opened lately, the next events' lists) and a
// queue of what they did with no signal, which is sent when the signal is back.

import { z } from "zod";

export const RECORD_TYPES = ["account", "lead", "opportunity"] as const;
export type RecordType = (typeof RECORD_TYPES)[number];
export type RecordRef = { type: RecordType; id: string };

/** How many recently opened records are kept for offline reading. */
export const MAX_RECENT = 12;
/** How many queued items one sync request may carry. */
export const MAX_SYNC_ITEMS = 50;

export type OfflineFact = { label: string; value: string };
export type OfflinePerson = { id: string; name: string; phone: string | null };

/** One recently opened record, as it reads with no signal. */
export type OfflineRecord = {
  ref: RecordRef;
  title: string;
  subtitle: string;
  facts: OfflineFact[];
  /** People at the account, for "who was it with". */
  people: OfflinePerson[];
  /** Where an engagement on this record is logged; null for a lead. */
  accountId: string | null;
  /** A lead's notes as they were when the copy was taken: what an offline note is added to. */
  notes: string | null;
  href: string;
};

export type OfflineTask = {
  id: string;
  title: string;
  due: string;
  overdue: boolean;
  about: string;
};

export type OfflineBriefingItem = { key: string; name: string; detail: string; reason: string };

export type OfflineAttendee = { contactId: string; name: string; attended: boolean };
export type OfflineEvent = {
  id: string;
  title: string;
  when: string;
  place: string | null;
  attendees: OfflineAttendee[];
};

/** Whose copy this is. Queued work is only ever sent as the person who made it. */
export type OfflineIdentity = {
  userId: string;
  organisationId: string;
  userName: string;
  organisationName: string;
};

export type OfflineSnapshot = {
  identity: OfflineIdentity;
  /** ISO time the copy was taken, and the same as people read it. */
  takenAt: string;
  takenAtLabel: string;
  /** The organisation's day (YYYY-MM-DD) when the copy was taken: the date an offline log gets. */
  today: string;
  tasks: OfflineTask[];
  briefing: { items: OfflineBriefingItem[]; changes: string[] };
  records: OfflineRecord[];
  events: OfflineEvent[];
  /** False for a role that may not log engagement: the copy is then read-only. */
  canLog: boolean;
};

export const SYNC_KINDS = ["ENGAGEMENT", "NOTE", "CHECK_IN"] as const;
export type SyncKind = (typeof SYNC_KINDS)[number];

const id = z.string().trim().min(1).max(64);
const text = (max: number, hint: string) =>
  z
    .string({ error: hint })
    .trim()
    .min(1, hint)
    .max(max, `Keep it under ${max.toLocaleString("en")} characters.`);

export const OFFLINE_ENGAGEMENT_TYPES = ["MEETING", "DEMO", "DC_TOUR", "EVENT"] as const;

const engagementPayload = z.object({
  accountId: id,
  contactId: id.nullable().default(null),
  type: z.enum(OFFLINE_ENGAGEMENT_TYPES, { error: "Pick what happened from the list." }),
  title: text(120, "Say what happened in a few words."),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick the date it happened."),
  body: z.string().trim().max(2000, "Keep notes under 2,000 characters.").default(""),
});

const notePayload = z.object({
  subject: z.object({ type: z.enum(RECORD_TYPES), id }),
  text: text(1800, "Write the note."),
  /** Lead notes only: the notes this one was written against (null: there were none). */
  base: z.string().max(4000).nullable().default(null),
  /** Lead notes only: add the note even though the notes changed meanwhile. */
  keepBoth: z.boolean().default(false),
});

const checkInPayload = z.object({ eventId: id, contactId: id });

const common = {
  /** Made on the device: sending an item twice writes once. */
  clientId: z.string().trim().min(8).max(64),
  queuedAt: z.iso.datetime({ error: "That item has no time." }),
};

export const syncItemSchema = z.discriminatedUnion("kind", [
  z.object({ ...common, kind: z.literal("ENGAGEMENT"), payload: engagementPayload }),
  z.object({ ...common, kind: z.literal("NOTE"), payload: notePayload }),
  z.object({ ...common, kind: z.literal("CHECK_IN"), payload: checkInPayload }),
]);
export type SyncItem = z.output<typeof syncItemSchema>;
/** What the device keeps: the same item before the server's defaults are filled in. */
export type QueuedItem = z.input<typeof syncItemSchema>;

export const syncRequestSchema = z.object({
  /** Who queued the items; they are refused when someone else is signed in. */
  identity: z.object({ userId: id, organisationId: id }),
  items: z
    .array(z.unknown())
    .min(1, "There is nothing to send.")
    .max(MAX_SYNC_ITEMS, `Send at most ${MAX_SYNC_ITEMS} items at a time.`),
});

export const SYNC_STATUSES = ["SYNCED", "CONFLICT", "REJECTED"] as const;
export type SyncStatus = (typeof SYNC_STATUSES)[number];

/**
 * The server's answer for one item. SYNCED: written (or already written). CONFLICT: the record
 * changed or went away meanwhile, the person decides. REJECTED: it can never be written as it
 * is (not allowed, not valid).
 */
export type SyncResult = {
  clientId: string;
  status: SyncStatus;
  message: string | null;
  /** A lead note's conflict: the notes as they are now, to add to or leave. */
  current?: string | null;
};
