// privacy module - pure rules for the do-not-contact list, opt-out replies, retention and erase
// of lead data (E13-46). No database, no network. Unit-tested in service.test.ts.

import type { DoNotContactKind, IdentityKind, LeadChannel } from "@prisma/client";

import { normalizePhone } from "@/modules/accounts/phone";

import {
  DECISION_MAKERS_KEY,
  IMPORT_MAX_LINES,
  PERSONAL_FIELDS,
  POLITE_WORDS,
  RETENTION,
  STOP_PHRASES,
  type DncKey,
  type ImportProblem,
  type RetentionKind,
  type RetentionOverrides,
} from "./types";

// ---------- Opt-out replies ----------

/** Lower case, apostrophes dropped, other punctuation as spaces, spaces collapsed. */
export function normaliseText(text: string | null | undefined): string {
  return (text ?? "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/['’`]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const STOP_SET = new Set(Object.values(STOP_PHRASES).flat().map(normaliseText));
const POLITE = [...POLITE_WORDS].map(normaliseText).sort((a, b) => b.length - a.length);

/** Strips polite words from both ends: "stop please" -> "stop", "pls unsubscribe" -> "unsubscribe". */
function withoutPoliteWords(text: string): string {
  let t = ` ${text} `;
  let changed = true;
  while (changed) {
    changed = false;
    for (const p of POLITE) {
      if (t.startsWith(` ${p} `)) {
        t = t.slice(p.length + 1);
        changed = true;
      }
      if (t.endsWith(` ${p} `)) {
        t = t.slice(0, t.length - p.length - 1);
        changed = true;
      }
    }
  }
  return t.trim();
}

/**
 * True when the whole message is an opt-out in English, Bemba or Nyanja (STOP_PHRASES), maybe
 * with a polite word around it. A sentence that only contains the word is not one.
 */
export function isStopMessage(text: string | null | undefined): boolean {
  const t = normaliseText(text);
  if (!t || t.length > 60) return false;
  return STOP_SET.has(t) || STOP_SET.has(withoutPoliteWords(t));
}

/** The channel the one confirmation goes out on, or null when the CRM cannot send on it. */
export function confirmationChannel(channel: LeadChannel): "sms" | "email" | "whatsapp" | null {
  switch (channel) {
    case "SMS":
      return "sms";
    case "EMAIL":
      return "email";
    case "WHATSAPP":
      return "whatsapp";
    default:
      return null;
  }
}

// ---------- The list ----------

const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const DOMAIN = /^(?=.{3,200}$)([a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/;

/** "https://www.Kafue.example/about" or "@kafue.example" -> "kafue.example"; null if not a domain. */
export function normaliseDomain(raw: string): string | null {
  const v = raw
    .trim()
    .toLowerCase()
    .replace(/^[a-z]+:\/\//, "")
    .replace(/^[^@/]*@/, "")
    .replace(/[/?#].*$/, "")
    .replace(/:\d+$/, "")
    .replace(/^www\./, "")
    .replace(/\.$/, "");
  return DOMAIN.test(v) ? v : null;
}

/** An entry's value in the form it is stored and compared in; null when it is not valid. */
export function normaliseDnc(kind: DoNotContactKind, raw: string): string | null {
  const v = raw.trim();
  if (!v) return null;
  switch (kind) {
    case "EMAIL": {
      const e = v.toLowerCase().replace(/^mailto:/, "");
      return EMAIL.test(e) ? e : null;
    }
    case "PHONE":
      return normalizePhone(v);
    case "DOMAIN":
      return normaliseDomain(v);
    case "CHANNEL_ID": {
      const id = v.replace(/^@+/, "").toLowerCase();
      return id && !/\s/.test(id) ? id.slice(0, 200) : null;
    }
  }
}

/** "mail.kafue.example" -> ["mail.kafue.example", "kafue.example"]: a listed parent matches. */
export function domainSuffixes(domain: string): string[] {
  const labels = domain.split(".");
  return labels.slice(0, -1).map((_, i) => labels.slice(i).join("."));
}

/**
 * Every entry that would stop this person: their emails and the emails' domains, their phone
 * numbers (a WhatsApp id is a phone number) and their other channel ids.
 */
export function dncKeysFor(person: {
  email?: string | null;
  phone?: string | null;
  identities?: readonly { kind: IdentityKind; value: string }[] | null;
}): DncKey[] {
  const out = new Map<string, DncKey>();
  const add = (kind: DoNotContactKind, raw: string | null | undefined) => {
    const value = raw ? normaliseDnc(kind, raw) : null;
    if (value) out.set(`${kind}:${value}`, { kind, value });
  };
  const emails = [
    person.email,
    ...(person.identities ?? []).filter((i) => i.kind === "EMAIL").map((i) => i.value),
  ];
  for (const e of emails) {
    add("EMAIL", e);
    const domain = e?.includes("@") ? normaliseDomain(e) : null;
    if (domain) for (const d of domainSuffixes(domain)) add("DOMAIN", d);
  }
  add("PHONE", person.phone);
  for (const id of person.identities ?? []) {
    if (id.kind === "PHONE" || id.kind === "WHATSAPP") add("PHONE", id.value);
    if (id.kind !== "EMAIL" && id.kind !== "PHONE") add("CHANNEL_ID", id.value);
  }
  return [...out.values()];
}

/** The entries an opt-out adds: the person's own email, phone and ids (never a whole domain). */
export function optOutKeys(person: Parameters<typeof dncKeysFor>[0]): DncKey[] {
  return dncKeysFor(person).filter((k) => k.kind !== "DOMAIN");
}

/** Whether a message on this channel to this person is blocked by one of the listed keys. */
export function blockedBy(
  listed: readonly DncKey[],
  person: Parameters<typeof dncKeysFor>[0],
): DncKey | null {
  const set = new Set(listed.map((k) => `${k.kind}:${k.value}`));
  return dncKeysFor(person).find((k) => set.has(`${k.kind}:${k.value}`)) ?? null;
}

const KIND_WORDS: Record<string, DoNotContactKind> = {
  email: "EMAIL",
  phone: "PHONE",
  mobile: "PHONE",
  domain: "DOMAIN",
  channel: "CHANNEL_ID",
  channel_id: "CHANNEL_ID",
  "channel id": "CHANNEL_ID",
  channelid: "CHANNEL_ID",
  id: "CHANNEL_ID",
};

/** What a bare value is: an email, a phone number or a domain. Null when it cannot tell. */
export function guessDncKind(value: string): DoNotContactKind | null {
  const v = value.trim();
  if (normaliseDnc("EMAIL", v)) return "EMAIL";
  if (/^[+\d][\d\s().-]+$/.test(v) && normaliseDnc("PHONE", v)) return "PHONE";
  if (normaliseDomain(v) && !v.includes("@")) return "DOMAIN";
  return null;
}

/** A first line made only of these is a header. */
const HEADER_WORDS = /^(kind|type|value|email|phone|domain|reason|channel ?id)$/i;

/** Splits one CSV line on commas, honouring double quotes. */
function csvCells(line: string): string[] {
  const cells: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (quoted && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else quoted = !quoted;
    } else if ((ch === "," || ch === ";" || ch === "\t") && !quoted) {
      cells.push(cur.trim());
      cur = "";
    } else cur += ch;
  }
  cells.push(cur.trim());
  return cells;
}

/**
 * A pasted list or CSV file: one entry a line, as `value`, `kind,value` or `kind,value,reason`
 * (a header line naming the columns is skipped). A bare value's kind is guessed (email, phone
 * or domain); a channel id needs its kind. Lines that cannot be read come back as problems.
 */
export function parseDncImport(text: string): {
  entries: (DncKey & { reason: string | null })[];
  problems: ImportProblem[];
} {
  const lines = text.split(/\r?\n/);
  const entries = new Map<string, DncKey & { reason: string | null }>();
  const problems: ImportProblem[] = [];
  lines.forEach((raw, i) => {
    const line = raw.trim();
    if (!line || line.startsWith("#")) return;
    const cells = csvCells(line);
    const first = (cells[0] ?? "").toLowerCase();
    if (i === 0 && cells.every((c) => HEADER_WORDS.test(c))) return;
    if (entries.size + problems.length >= IMPORT_MAX_LINES) {
      if (problems.at(-1)?.reason !== "LIMIT") {
        problems.push({ line: i + 1, text: line.slice(0, 120), reason: "LIMIT" });
      }
      return;
    }
    const named = KIND_WORDS[first];
    const value = named ? (cells[1] ?? "") : (cells[0] ?? "");
    const reason = (named ? cells[2] : cells[1])?.trim().slice(0, 300) || null;
    const kind = named ?? guessDncKind(value);
    if (!kind) {
      problems.push({ line: i + 1, text: line.slice(0, 120), reason: "UNKNOWN_KIND" });
      return;
    }
    const normalised = normaliseDnc(kind, value);
    if (!normalised) {
      problems.push({ line: i + 1, text: line.slice(0, 120), reason: "INVALID" });
      return;
    }
    const key = `${kind}:${normalised}`;
    if (!entries.has(key)) entries.set(key, { kind, value: normalised, reason });
  });
  return { entries: [...entries.values()], problems };
}

export const IMPORT_PROBLEM_TEXT: Record<string, string> = {
  UNKNOWN_KIND: "Say what it is: email, phone, domain or channel id.",
  INVALID: "This is not a valid value for its kind.",
  LIMIT: "Over 2,000 lines: import the rest separately.",
};

// ---------- Retention ----------

/** The organisation's period for a kind, clamped to the table's limits; the default otherwise. */
export function retentionDays(kind: RetentionKind, overrides: RetentionOverrides = {}): number {
  const rule = RETENTION[kind];
  const chosen = overrides[kind];
  if (chosen === undefined || !Number.isFinite(chosen)) return rule.defaultDays;
  return Math.min(rule.maxDays, Math.max(rule.minDays, Math.round(chosen)));
}

/** For each kind, the time before which its data is deleted. */
export function retentionCutoffs(
  now: Date,
  overrides: RetentionOverrides = {},
): Record<RetentionKind, Date> {
  const day = 24 * 60 * 60 * 1000;
  const out = {} as Record<RetentionKind, Date>;
  for (const kind of Object.keys(RETENTION) as RetentionKind[]) {
    out[kind] = new Date(now.getTime() - retentionDays(kind, overrides) * day);
  }
  return out;
}

// ---------- Erase ----------

export type Person = { names: string[]; emails: string[]; phones: string[] };

/** Digits only, for comparing phone numbers however they were written. */
const digits = (s: string) => s.replace(/\D/g, "");

/**
 * Whether a quote names the person: their full name, an email or a phone number (the last nine
 * digits, so "0977 123 456" matches "+260977123456"). A first name alone is not enough.
 */
export function mentionsPerson(text: string | null | undefined, person: Person): boolean {
  if (!text) return false;
  const lower = normaliseText(text);
  const raw = text.toLowerCase();
  if (person.emails.some((e) => e && raw.includes(e.toLowerCase()))) return true;
  const textDigits = digits(text);
  if (
    person.phones.some((p) => digits(p).length >= 9 && textDigits.includes(digits(p).slice(-9)))
  ) {
    return true;
  }
  return person.names.some((n) => {
    const name = normaliseText(n);
    return name.includes(" ") && ` ${lower} `.includes(` ${name} `);
  });
}

/**
 * The lead's enrichment without what names a person: the decision-maker suggestions and where
 * the contact's name, email and phone came from. Company facts stay.
 */
export function withoutPersonalEnrichment(enrichment: unknown): Record<string, unknown> | null {
  if (!enrichment || typeof enrichment !== "object" || Array.isArray(enrichment)) return null;
  const drop = new Set<string>([DECISION_MAKERS_KEY, ...PERSONAL_FIELDS]);
  const kept = Object.fromEntries(
    Object.entries(enrichment as Record<string, unknown>).filter(([k]) => !drop.has(k)),
  );
  return Object.keys(kept).length ? kept : null;
}

/**
 * Where the lead's personal fields came from (spec section 9, provenance): the channel and source
 * that sent them and when. Only fields that have a value.
 */
export function personalProvenance(
  lead: { contactName: string; email: string | null; phone: string | null },
  from: { channel: LeadChannel; sourceKey: string | null; url?: string | null; at: Date },
  placeholderName: string,
): Record<string, { value: string; url: string | null; quote: null; at: string; source: string }> {
  const source = from.sourceKey ? `${from.channel}:${from.sourceKey}` : from.channel;
  const entry = (value: string) => ({
    value,
    url: from.url ?? null,
    quote: null,
    at: from.at.toISOString(),
    source,
  });
  return {
    ...(lead.contactName && lead.contactName !== placeholderName
      ? { contactName: entry(lead.contactName) }
      : {}),
    ...(lead.email ? { email: entry(lead.email) } : {}),
    ...(lead.phone ? { phone: entry(lead.phone) } : {}),
  };
}

/** The organisation's stored periods (Organisation.leadRetention), keeping only known kinds. */
export function readRetention(stored: unknown): RetentionOverrides {
  if (!stored || typeof stored !== "object" || Array.isArray(stored)) return {};
  const out: RetentionOverrides = {};
  for (const kind of Object.keys(RETENTION) as RetentionKind[]) {
    const v = (stored as Record<string, unknown>)[kind];
    if (typeof v === "number" && Number.isFinite(v)) out[kind] = retentionDays(kind, { [kind]: v });
  }
  return out;
}
