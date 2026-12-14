// mailsync module - mailbox and calendar sync (E17-05).
//
// Pure business logic - no DB access, no I/O. Unit tests: `service.test.ts`.
// Which mail and meetings are skipped, who on them is a customer, what each becomes on the
// timeline, and the signed state of the connect flow.

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

// ---------- What the connector hands over ----------

export type Person = { address: string; name?: string | null };

export type MailItem = {
  /** The Message-ID header: the same in the sender's and every recipient's mailbox. */
  id: string;
  from: Person;
  to: Person[];
  cc: Person[];
  subject: string;
  /** A short plain-text start of the message. */
  snippet: string;
  /** The whole text, when the connector was asked for it. */
  body?: string | null;
  at: Date;
  /** The mail carries a List-Unsubscribe header. */
  list: boolean;
  /** Precedence bulk or list, or Auto-Submitted other than "no". */
  automated: boolean;
  /** Marked private or confidential in the mailbox. */
  private: boolean;
  /** On a returned-mail notice: who it could not reach, when the provider says (E14-10). */
  failedRecipients?: string[];
};

export type MeetingItem = {
  /** The iCalendar UID: the same in every attendee's calendar. */
  id: string;
  title: string;
  startsAt: Date;
  endsAt: Date;
  organizer: Person | null;
  attendees: Person[];
  private: boolean;
  cancelled: boolean;
};

// ---------- Addresses ----------

/** An address as it is compared: lower case, no display name, no angle brackets. */
export function normaliseAddress(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const inner = /<([^<>]+)>/.exec(raw)?.[1] ?? raw;
  const address = inner.trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address) ? address : null;
}

export const domainOf = (address: string): string => address.slice(address.lastIndexOf("@") + 1);

/** Domains anyone can have an address on: sharing one does not make two people colleagues. */
export const PUBLIC_MAIL_DOMAINS: ReadonlySet<string> = new Set([
  "gmail.com",
  "googlemail.com",
  "yahoo.com",
  "yahoo.co.uk",
  "outlook.com",
  "hotmail.com",
  "live.com",
  "icloud.com",
  "me.com",
  "proton.me",
  "protonmail.com",
  "aol.com",
  "zoho.com",
  "yandex.com",
]);

export type Internal = {
  /** Every user's own address in the organisation. */
  addresses: ReadonlySet<string>;
  /** The users' company domains (never a public mail domain). */
  domains: ReadonlySet<string>;
};

/** Who counts as a colleague, from the organisation's users and connected mailboxes. */
export function internalOf(addresses: readonly (string | null | undefined)[]): Internal {
  const own = new Set<string>();
  const domains = new Set<string>();
  for (const raw of addresses) {
    const a = normaliseAddress(raw);
    if (!a) continue;
    own.add(a);
    const d = domainOf(a);
    if (!PUBLIC_MAIL_DOMAINS.has(d)) domains.add(d);
  }
  return { addresses: own, domains };
}

export function isInternal(address: string, internal: Internal): boolean {
  return internal.addresses.has(address) || internal.domains.has(domainOf(address));
}

const ROBOT_LOCAL =
  /^(no[-_.]?reply|do[-_.]?not[-_.]?reply|donotreply|mailer[-_.]?daemon|postmaster|bounces?|notifications?|newsletter|news|updates|marketing|alerts?)([-+_.].*)?$/;

/** A sender nobody reads replies to. */
export function isRobotSender(address: string): boolean {
  return ROBOT_LOCAL.test(address.slice(0, address.lastIndexOf("@")));
}

// ---------- Skip rules ----------

export type SkipReason =
  "PRIVATE" | "NEWSLETTER" | "NO_REPLY" | "INTERNAL" | "CANCELLED" | "NOT_YET";

export const SKIP_LABEL: Record<SkipReason, string> = {
  PRIVATE: "marked private",
  NEWSLETTER: "a newsletter or automatic mail",
  NO_REPLY: "from a no-reply sender",
  INTERNAL: "between colleagues only",
  CANCELLED: "a cancelled meeting",
  NOT_YET: "a meeting that has not happened yet",
};

const people = (list: readonly Person[]): string[] =>
  list.flatMap((p) => {
    const a = normaliseAddress(p.address);
    return a ? [a] : [];
  });

/** Everyone on a mail except the mailbox's owner and their colleagues, in the order named. */
export function outsiders(
  mail: Pick<MailItem, "from" | "to" | "cc">,
  internal: Internal,
): string[] {
  const all = [...people([mail.from]), ...people(mail.to), ...people(mail.cc)];
  return [...new Set(all)].filter((a) => !isInternal(a, internal));
}

/** Why a mail is not synced, or null when it may be. */
export function mailSkip(mail: MailItem, internal: Internal): SkipReason | null {
  if (mail.private) return "PRIVATE";
  const from = normaliseAddress(mail.from.address);
  if (mail.list || mail.automated) return "NEWSLETTER";
  if (!from || isRobotSender(from)) return "NO_REPLY";
  if (outsiders(mail, internal).length === 0) return "INTERNAL";
  return null;
}

/** OUT when the mailbox's owner or a colleague wrote it, IN when a customer did. */
export function mailDirection(mail: Pick<MailItem, "from">, internal: Internal): "IN" | "OUT" {
  const from = normaliseAddress(mail.from.address);
  return from && isInternal(from, internal) ? "OUT" : "IN";
}

/** The people on a meeting who are not colleagues. */
export function meetingOutsiders(meeting: MeetingItem, internal: Internal): string[] {
  const all = people([...(meeting.organizer ? [meeting.organizer] : []), ...meeting.attendees]);
  return [...new Set(all)].filter((a) => !isInternal(a, internal));
}

/** Why a meeting is not synced, or null. Only meetings that have ended are logged. */
export function meetingSkip(
  meeting: MeetingItem,
  internal: Internal,
  now: Date,
): SkipReason | null {
  if (meeting.private) return "PRIVATE";
  if (meeting.cancelled) return "CANCELLED";
  if (meeting.endsAt.getTime() > now.getTime()) return "NOT_YET";
  if (meetingOutsiders(meeting, internal).length === 0) return "INTERNAL";
  return null;
}

// ---------- Matching ----------

export type Known =
  { kind: "contact"; contactId: string; accountId: string } | { kind: "lead"; leadId: string };

/**
 * The record an item belongs on: the first person named who is a contact, else the first who
 * is an open lead. Null when nobody is known: the item is left alone.
 */
export function matchKnown(
  addresses: readonly string[],
  known: ReadonlyMap<string, Known>,
): Known | null {
  const found = addresses.flatMap((a) => {
    const k = known.get(a);
    return k ? [k] : [];
  });
  return found.find((k) => k.kind === "contact") ?? found[0] ?? null;
}

// ---------- What it becomes ----------

export const SNIPPET_MAX = 240;
export const BODY_MAX = 20_000;
export const SUBJECT_MAX = 200;

export function snippetOf(text: string | null | undefined, max = SNIPPET_MAX): string {
  const clean = (text ?? "").replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
}

export const subjectOf = (raw: string | null | undefined): string =>
  snippetOf(raw, SUBJECT_MAX) || "(no subject)";

/** The marker on everything the sync adds, so it can be told from what a person logged. */
export const SYNC_SOURCE = "mailbox-sync";

export type TimelineDraft = {
  title: string;
  body: string | null;
  occurredAt: Date;
  meta: { source: typeof SYNC_SOURCE; kind: "EMAIL" | "MEETING"; people: string[]; full: boolean };
};

/** A mail as it is kept: subject, people, time and a snippet; the whole text only when asked. */
export function mailDraft(mail: MailItem, opts: { fullBody: boolean }): TimelineDraft {
  const full = opts.fullBody && !!mail.body?.trim();
  return {
    title: subjectOf(mail.subject),
    body: full
      ? mail.body!.trim().slice(0, BODY_MAX)
      : snippetOf(mail.snippet || mail.body) || null,
    occurredAt: mail.at,
    meta: {
      source: SYNC_SOURCE,
      kind: "EMAIL",
      people: [...new Set([...people([mail.from]), ...people(mail.to), ...people(mail.cc)])],
      full,
    },
  };
}

export function meetingDraft(meeting: MeetingItem): TimelineDraft {
  const who = people([...(meeting.organizer ? [meeting.organizer] : []), ...meeting.attendees]);
  const minutes = Math.max(
    0,
    Math.round((meeting.endsAt.getTime() - meeting.startsAt.getTime()) / 60_000),
  );
  return {
    title: subjectOf(meeting.title),
    body: minutes ? `${minutes} minute meeting from the calendar.` : "Meeting from the calendar.",
    occurredAt: meeting.startsAt,
    meta: { source: SYNC_SOURCE, kind: "MEETING", people: [...new Set(who)], full: false },
  };
}

// ---------- The sync window ----------

/** A first sync reads this far back. */
export const FIRST_SYNC_DAYS = 14;
/** A connected mailbox is read again after this long. */
export const SYNC_EVERY_MS = 15 * 60_000;
/** Each read overlaps the last by this much, so mail that arrived late is not missed. */
export const SYNC_OVERLAP_MS = 10 * 60_000;

export function syncWindow(syncedTo: Date | null, now: Date): { since: Date; until: Date } {
  const since = syncedTo
    ? new Date(syncedTo.getTime() - SYNC_OVERLAP_MS)
    : new Date(now.getTime() - FIRST_SYNC_DAYS * 86_400_000);
  return { since, until: now };
}

export function syncDue(lastSyncAt: Date | null, now: Date): boolean {
  return !lastSyncAt || now.getTime() - lastSyncAt.getTime() >= SYNC_EVERY_MS;
}

/** An access token is renewed when it has under five minutes left. */
export function tokenStale(expiresAt: Date | null, now: Date): boolean {
  return !!expiresAt && expiresAt.getTime() - now.getTime() < 5 * 60_000;
}

// ---------- The connect flow's state ----------

export const MAILBOX_PROVIDERS = ["google", "microsoft"] as const;
export type MailboxProviderKey = (typeof MAILBOX_PROVIDERS)[number];
export const isMailboxProvider = (v: unknown): v is MailboxProviderKey =>
  MAILBOX_PROVIDERS.some((p) => p === v);

export const PROVIDER_LABEL: Record<MailboxProviderKey, string> = {
  google: "Google",
  microsoft: "Microsoft",
};

export const STATE_TTL_SECONDS = 10 * 60;
export const NONCE_COOKIE = "ballo_mailbox_oauth";

export type ConnectState = {
  organisationId: string;
  userId: string;
  provider: MailboxProviderKey;
  nonce: string;
  /** Unix seconds after which the state is refused. */
  expires: number;
};

const mac = (secret: string, data: string): string =>
  createHmac("sha256", `mailbox-oauth:${secret}`).update(data, "utf8").digest("base64url");

export const newNonce = (): string => randomBytes(16).toString("base64url");

/** `<payload>.<mac>`: tamper-evident, and tied to the user and browser that started it. */
export function signState(state: ConnectState, secret: string): string {
  const payload = Buffer.from(
    JSON.stringify({
      o: state.organisationId,
      u: state.userId,
      p: state.provider,
      n: state.nonce,
      e: state.expires,
    }),
    "utf8",
  ).toString("base64url");
  return `${payload}.${mac(secret, payload)}`;
}

/** The state, or null when it is forged, expired or not ours. */
export function verifyState(
  raw: string | null | undefined,
  secret: string,
  nowSeconds: number,
): ConnectState | null {
  if (!raw) return null;
  const [payload, sig, extra] = raw.split(".");
  if (!payload || !sig || extra !== undefined) return null;
  const want = Buffer.from(mac(secret, payload));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    const v = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Record<
      string,
      unknown
    >;
    if (
      typeof v.o !== "string" ||
      typeof v.u !== "string" ||
      typeof v.n !== "string" ||
      typeof v.e !== "number" ||
      !isMailboxProvider(v.p) ||
      v.e < nowSeconds
    ) {
      return null;
    }
    return { organisationId: v.o, userId: v.u, provider: v.p, nonce: v.n, expires: v.e };
  } catch {
    return null;
  }
}

/** The row a stored token belongs to, bound into its ciphertext. */
export const tokenContext = (organisationId: string, userId: string, provider: string): string =>
  `mailbox:${organisationId}:${userId}:${provider}`;
