// pipeline module - lead intake rules (E9-09). Pure: no database, no network. Unit-tested in
// service.test.ts. Rules are tables (free-mail domains, sector keywords), not scattered ifs.

import type { LeadChannel, LeadStatus } from "@prisma/client";

import { DEFAULT_TIME_ZONE, formatDateTime } from "@/lib/dates";
import { formatPhone, normalizePhone } from "@/modules/accounts/phone";
import { senderEmail } from "@/modules/integrations/email-inbound/service";
import { DEFAULT_SECTORS, type SectorKey, type SectorOption } from "@/modules/sectors/types";

import { CHANNEL_LABEL, type DraftResult, type IntakeItem } from "./types";

export { createRateLimiter, type RateLimiter } from "@/modules/integrations/email-inbound/service";

/** Shown until a rep finds out who to talk to (a tender notice names no person). */
export const UNKNOWN_CONTACT = "Unknown contact";
/** Shown until a rep finds out the company (an SMS from an unknown number has none). */
export const UNKNOWN_COMPANY = "Unknown company";
/** The lead form takes notes up to 2,000 characters; intake never writes more. */
export const NOTES_MAX = 2000;
/** The part of one message kept on the notes. */
export const MESSAGE_MAX = 1500;

/** Personal mailboxes: the domain says nothing about the company. */
const FREE_MAIL = new Set([
  "gmail",
  "googlemail",
  "yahoo",
  "ymail",
  "hotmail",
  "outlook",
  "live",
  "msn",
  "icloud",
  "me",
  "aol",
  "proton",
  "protonmail",
  "zoho",
  "gmx",
  "mail",
  "yandex",
]);

/** Second-level labels under a country code ("co.zm", "gov.zm", "ac.uk"). */
const SECOND_LEVEL = new Set(["co", "com", "org", "gov", "ac", "net", "edu", "ltd", "or"]);

/**
 * Words that point at one of the standard sectors. First match wins, in table order. Words match
 * whole, with an optional plural "s". An organisation that has renamed, archived or deleted a
 * standard sector only gets it if it still uses that key (E12-15).
 */
const SECTOR_KEYWORDS: readonly (readonly [SectorKey, readonly string[]])[] = [
  ["BANKING", ["bank", "banking", "microfinance", "insurance", "insurer", "finance", "lender"]],
  ["MINING", ["mine", "mining", "copper", "quarry", "minerals", "cobalt"]],
  ["TELECOMS", ["telecom", "telecoms", "telco", "isp"]],
  ["GOVERNMENT", ["ministry", "council", "government", "authority", "municipal", "agency"]],
  ["NGO", ["ngo", "foundation", "charity", "relief", "mission"]],
  [
    "EDUCATION_HEALTH",
    ["school", "university", "college", "academy", "hospital", "clinic", "health", "pharmacy"],
  ],
  ["ENERGY", ["energy", "solar", "power", "fuel", "oil", "petroleum", "electricity", "utility"]],
  ["RETAIL", ["retail", "shop", "store", "supermarket", "wholesale", "hardware", "mall"]],
];

const titleCase = (words: string[]) =>
  words
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(" ");

export function emailDomain(email: string): string | null {
  const at = email.lastIndexOf("@");
  if (at < 1 || at === email.length - 1) return null;
  return email
    .slice(at + 1)
    .trim()
    .toLowerCase();
}

/** The company label of a domain ("mail.chongwe-council.gov.zm" -> "chongwe-council"). */
function companyLabel(domain: string): string | null {
  const labels = domain.split(".").filter(Boolean);
  if (labels.length < 2) return null;
  labels.pop();
  if (labels.length > 1 && SECOND_LEVEL.has(labels[labels.length - 1]!)) labels.pop();
  return labels[labels.length - 1] ?? null;
}

/** "ops@lusaka-grain-traders.com" -> "Lusaka Grain Traders"; null for free mail. */
export function companyFromEmail(email: string): string | null {
  const domain = emailDomain(email);
  const label = domain ? companyLabel(domain) : null;
  if (!label || FREE_MAIL.has(label)) return null;
  return titleCase(label.split(/[-_]/)) || null;
}

/** "ruth.phiri@x.zm" -> "Ruth Phiri". */
export function nameFromEmail(email: string): string | null {
  const local = email.slice(0, email.indexOf("@"));
  const words = local.split(/[._+-]/).map((w) => w.replace(/\d+/g, ""));
  return titleCase(words) || null;
}

/** The display name of a From header ("Ruth Phiri <ruth@x.zm>" -> "Ruth Phiri"). */
export function displayName(from: string): string | null {
  const lt = from.indexOf("<");
  if (lt < 0) return null;
  const name = from
    .slice(0, lt)
    .trim()
    .replace(/^["']|["']$/g, "")
    .trim();
  return name || null;
}

/** The first number in the text that is a valid phone, as E.164. */
export function findPhone(text: string): string | null {
  for (const m of text.matchAll(/\+?\d[\d\s().-]{6,}\d/g)) {
    const phone = normalizePhone(m[0]);
    if (phone) return phone;
  }
  return null;
}

/**
 * The organisation's sector the text most likely belongs to: the keyword table for the standard
 * sectors it uses, then any of its own sectors whose name appears in the text ("Agriculture").
 * Archived sectors are never guessed.
 */
export function guessSector(
  text: string,
  sectors: readonly SectorOption[] = DEFAULT_SECTORS,
): SectorKey | null {
  const words = new Set(text.toLowerCase().match(/[a-z]+/g) ?? []);
  const has = (w: string) => words.has(w) || words.has(`${w}s`);
  const offered = sectors.filter((s) => !s.archived);
  for (const [sector, keywords] of SECTOR_KEYWORDS) {
    if (offered.some((s) => s.key === sector) && keywords.some(has)) return sector;
  }
  for (const s of offered) {
    const nameWords = s.name.toLowerCase().match(/[a-z]+/g) ?? [];
    if (nameWords.some((w) => w.length > 2 && has(w))) return s.key;
  }
  return null;
}

/** "Website form, 1 Dec 2026, 10:30: <message>", in the organisation's time zone (E12-16). */
export function intakeNote(
  channel: LeadChannel,
  message: string | null | undefined,
  at: Date,
  timeZone: string = DEFAULT_TIME_ZONE,
): string {
  const head = `${CHANNEL_LABEL[channel]}, ${formatDateTime(at, { timeZone, homeZone: timeZone })}`;
  const body = (message ?? "").trim().slice(0, MESSAGE_MAX);
  return body ? `${head}: ${body}` : head;
}

/** Adds a note under the existing ones; when too long, the oldest text is dropped. */
export function appendNote(existing: string | null | undefined, note: string): string {
  const joined = existing ? `${existing}\n\n${note}` : note;
  return joined.length > NOTES_MAX ? joined.slice(-NOTES_MAX) : joined;
}

/** Whether an email domain belongs to a website ("mail.kafue.zm" and "https://www.kafue.zm/"). */
export function domainMatchesWebsite(domain: string, website: string | null | undefined): boolean {
  if (!website) return false;
  const host = website
    .trim()
    .toLowerCase()
    .replace(/^[a-z]+:\/\//, "")
    .split(/[/?#:]/)[0]!
    .replace(/^www\./, "");
  if (!host) return false;
  return domain === host || domain.endsWith(`.${host}`);
}

/** Whether the domain is a personal mailbox (no company behind it). */
export function isFreeMail(domain: string): boolean {
  const label = companyLabel(domain);
  return label === null || FREE_MAIL.has(label);
}

const OPEN: readonly LeadStatus[] = ["NEW", "CONTACTED", "QUALIFIED"];

/** A lead still being worked, so a new message from the same person belongs on it. */
export function isOpenLead(status: LeadStatus): boolean {
  return OPEN.includes(status);
}

const clean = (v: string | null | undefined, max = 120) => {
  const t = (v ?? "").trim();
  return t ? t.slice(0, max) : null;
};

/**
 * The lead fields for an item. Keeps what the person typed; fills the gaps from the email address
 * and the message. Refused when there is no email or phone, since nobody could follow it up,
 * unless it carries evidence, names an account or gives a channel id (lead engine, E13-03).
 */
export function buildLeadDraft(
  item: IntakeItem,
  now: Date,
  sectors: readonly SectorOption[] = DEFAULT_SECTORS,
  timeZone: string = DEFAULT_TIME_ZONE,
): DraftResult {
  const email =
    (item.email ? senderEmail(item.email) : null) ?? (item.from ? senderEmail(item.from) : null);
  const phone =
    (item.phone ? normalizePhone(item.phone) : null) ??
    (item.message ? findPhone(item.message) : null);
  // E13-03: a signal with evidence or about a known account is followed up from that, and a
  // message on WhatsApp or Messenger is answered on the channel id it came from.
  const signal =
    (item.evidence?.length ?? 0) > 0 || !!item.accountId || (item.identities?.length ?? 0) > 0;
  if (!email && !phone && !signal) return { ok: false, reason: "NO_CONTACT" };

  const contactName =
    clean(item.contactName) ??
    (item.from ? displayName(item.from) : null) ??
    (email ? nameFromEmail(email) : null) ??
    (phone ? formatPhone(phone) : null) ??
    UNKNOWN_CONTACT;
  const company =
    clean(item.company) ??
    (email ? (companyFromEmail(email) ?? contactName) : null) ??
    UNKNOWN_COMPANY;

  return {
    ok: true,
    draft: {
      company,
      contactName,
      email,
      phone,
      // A sector the sender named counts only if it is one the organisation uses.
      sector:
        (item.sector && sectors.some((s) => s.key === item.sector && !s.archived)
          ? item.sector
          : null) ?? guessSector(`${company} ${item.message ?? ""}`, sectors),
      notes: item.note?.trim()
        ? appendNote(intakeNote(item.channel, item.message, now, timeZone), item.note.trim())
        : intakeNote(item.channel, item.message, now, timeZone),
    },
  };
}
