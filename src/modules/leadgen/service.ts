// leadgen module - pure rules of the lead engine intake (E13-03). No database, no network.
// Unit-tested in service.test.ts. Rules are tables in code (review-first, legal suffixes,
// inbound channels), not scattered ifs.

import type {
  IdentityKind,
  LeadChannel,
  LeadKind,
  LeadLawfulBasis,
  LeadStatus,
} from "@prisma/client";

import { normalizePhone } from "@/modules/accounts/phone";

import {
  DEFAULT_THRESHOLD,
  EVIDENCE_MAX,
  MERGE_SUGGESTIONS_KEY,
  MESSAGE_BODY_MAX,
  REVIEW_FIRST,
  SIGNAL_MERGE_DAYS,
  SNIPPET_MAX,
  type EnrichedValue,
  type Enrichment,
  type EvidenceInput,
  type IdentityInput,
  type MergeSuggestion,
  type MessageInput,
} from "./types";

// ---------- Suggested or New (spec section 1, step 9) ----------

/** Whether a source's leads are always Suggested (spec section 3). Unknown keys are not. */
export function isReviewFirst(sourceKey: string | null | undefined): boolean {
  return !!sourceKey && REVIEW_FIRST[sourceKey] === true;
}

/**
 * SUGGESTED when the source is review-first or the item's confidence is under the source's
 * threshold; NEW otherwise. An item that states no confidence (every E9-09 channel) is NEW.
 */
export function intakeStatus(input: {
  sourceKey: string | null | undefined;
  confidence: number | null | undefined;
  threshold?: number | null;
}): Extract<LeadStatus, "NEW" | "SUGGESTED"> {
  if (isReviewFirst(input.sourceKey)) return "SUGGESTED";
  const threshold = input.threshold ?? DEFAULT_THRESHOLD;
  if (typeof input.confidence === "number" && input.confidence < threshold) return "SUGGESTED";
  return "NEW";
}

/** Confidence is 0 to 100 (spec section 4); anything else is clamped, a non-number dropped. */
export function clampConfidence(v: number | null | undefined): number | null {
  if (typeof v !== "number" || !Number.isFinite(v)) return null;
  return Math.max(0, Math.min(100, Math.round(v)));
}

/** The source key of the E9-09 channels, so their leads are counted per source (E13-44). */
const CHANNEL_SOURCE_KEY: Partial<Record<LeadChannel, string>> = {
  WEB_FORM: "web-form",
  EMAIL: "email",
  SMS: "sms",
  API: "api",
};

export function sourceKeyFor(
  channel: LeadChannel,
  given: string | null | undefined,
): string | null {
  const key = given?.trim();
  return key || CHANNEL_SOURCE_KEY[channel] || null;
}

// ---------- Lawful basis (spec section 9) ----------

/** Channels where the person reached out to us themselves. */
const INBOUND_CHANNELS: ReadonlySet<LeadChannel> = new Set<LeadChannel>([
  "MANUAL",
  "WEB_FORM",
  "EMAIL",
  "SMS",
  "API",
  "WHATSAPP",
  "FACEBOOK",
  "INSTAGRAM",
  "LINKEDIN",
  "X",
  "TIKTOK",
  "ADS",
  "CHAT",
  "PHONE",
  "EVENT",
  "REFERRAL",
  "CALENDAR",
]);

export function lawfulBasisFor(channel: LeadChannel, kind: LeadKind): LeadLawfulBasis {
  if (kind !== "NEW_BUSINESS") return "EXISTING_CUSTOMER";
  return INBOUND_CHANNELS.has(channel) ? "ASKED_US" : "PUBLIC_BUSINESS_LISTING";
}

// ---------- Matching a company (spec section 1, step 4) ----------

/** Words that do not tell two companies apart ("Kafue Foods Ltd" is "Kafue Foods"). */
const LEGAL_SUFFIXES = new Set([
  "ltd",
  "limited",
  "plc",
  "inc",
  "incorporated",
  "llc",
  "co",
  "company",
  "corp",
  "corporation",
  "pty",
  "the",
  "and",
]);

/** "The Kafue-Foods Co. Ltd" -> "kafue foods". Empty when nothing is left. */
export function normaliseCompanyName(name: string | null | undefined): string {
  return (name ?? "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .split(/[^a-z0-9]+/)
    .filter((w) => w && !LEGAL_SUFFIXES.has(w))
    .join(" ");
}

/** Same company by name, ignoring case, punctuation and legal suffixes. Placeholders never match. */
export function sameCompany(
  a: string | null | undefined,
  b: string | null | undefined,
  placeholder?: string,
): boolean {
  const na = normaliseCompanyName(a);
  if (!na || (placeholder && na === normaliseCompanyName(placeholder))) return false;
  return na === normaliseCompanyName(b);
}

/** The first word of a company's name to narrow a database search ("kafue foods" -> "kafue"). */
export function companySearchWord(name: string): string | null {
  const first = normaliseCompanyName(name).split(" ")[0];
  return first && first.length >= 2 ? first : null;
}

export function withinSignalWindow(createdAt: Date, now: Date): boolean {
  return now.getTime() - createdAt.getTime() <= SIGNAL_MERGE_DAYS * 86_400_000;
}

/** The earliest creation time a lead can have and still take a second signal. */
export function signalWindowStart(now: Date): Date {
  return new Date(now.getTime() - SIGNAL_MERGE_DAYS * 86_400_000);
}

// ---------- Evidence and messages (spec section 5) ----------

export type EvidenceRow = {
  url: string | null;
  title: string | null;
  snippet: string;
  kind: string;
  capturedAt: Date;
};

/**
 * The evidence rows to add to a lead that already holds `existing`: trimmed, snippets cut to
 * 500 characters, empty ones dropped, a URL stored once, and at most 20 per lead.
 */
export function evidenceToAdd(
  existing: { url: string | null }[],
  incoming: readonly EvidenceInput[] | null | undefined,
  now: Date,
): EvidenceRow[] {
  const seen = new Set(existing.map((e) => e.url).filter((u): u is string => !!u));
  const room = Math.max(0, EVIDENCE_MAX - existing.length);
  const out: EvidenceRow[] = [];
  for (const e of incoming ?? []) {
    if (out.length >= room) break;
    const snippet = e.snippet.trim().slice(0, SNIPPET_MAX);
    if (!snippet) continue;
    const url = e.url?.trim() || null;
    if (url && seen.has(url)) continue;
    if (url) seen.add(url);
    out.push({
      url,
      title: e.title?.trim().slice(0, 300) || null,
      snippet,
      kind: e.kind.trim().toUpperCase() || "PAGE",
      capturedAt: e.capturedAt ?? now,
    });
  }
  return out;
}

export type MessageRow = {
  direction: MessageInput["direction"];
  body: string;
  externalId: string | null;
  sentAt: Date;
};

/**
 * The messages to store for an item: the ones it carries, or else the single message the
 * person wrote, inbound, under the item's own reference.
 */
export function messagesToStore(
  item: {
    message?: string | null;
    messages?: readonly MessageInput[] | null;
    channelRef?: string | null;
  },
  now: Date,
): MessageRow[] {
  const given: readonly MessageInput[] = item.messages?.length
    ? item.messages
    : item.message
      ? [{ direction: "IN", body: item.message, externalId: item.channelRef }]
      : [];
  return given
    .map((m) => ({
      direction: m.direction,
      body: m.body.trim().slice(0, MESSAGE_BODY_MAX),
      externalId: m.externalId?.trim() || null,
      sentAt: m.sentAt ?? now,
    }))
    .filter((m) => m.body);
}

// ---------- Identities (a person's channel ids) ----------

const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

/** Lower-case email, E.164 phone, a handle without its "@"; null when it is not a valid id. */
export function normaliseIdentity(kind: IdentityKind, raw: string): string | null {
  const v = raw.trim();
  if (!v) return null;
  switch (kind) {
    case "EMAIL": {
      const e = v.toLowerCase();
      return EMAIL.test(e) ? e : null;
    }
    case "PHONE":
    case "WHATSAPP":
      return normalizePhone(v);
    case "X":
    case "INSTAGRAM":
    case "TIKTOK":
      return v.replace(/^@+/, "").toLowerCase() || null;
    default:
      return v.slice(0, 200);
  }
}

/** Every id the item gives for its person, normalised, each once. */
export function identitiesFor(
  person: { email: string | null; phone: string | null },
  extra: readonly IdentityInput[] | null | undefined,
): IdentityInput[] {
  const all: IdentityInput[] = [
    ...(person.email ? [{ kind: "EMAIL" as const, value: person.email }] : []),
    ...(person.phone ? [{ kind: "PHONE" as const, value: person.phone }] : []),
    ...(extra ?? []),
  ];
  const out: IdentityInput[] = [];
  const keys = new Set<string>();
  for (const id of all) {
    const value = normaliseIdentity(id.kind, id.value);
    if (!value) continue;
    const key = `${id.kind}:${value}`;
    if (keys.has(key)) continue;
    keys.add(key);
    out.push({ kind: id.kind, value });
  }
  return out;
}

/** Emails and phone numbers written in a message ("reach me on 0977 123 456"). */
export function idsInText(text: string | null | undefined): IdentityInput[] {
  if (!text) return [];
  const emails = (text.match(/[^\s@<>(),;:]+@[^\s@<>(),;:]+\.[a-z]{2,}/gi) ?? []).map((e) => ({
    kind: "EMAIL" as const,
    value: e,
  }));
  const phones = [...text.matchAll(/\+?\d[\d\s().-]{6,}\d/g)].map((m) => ({
    kind: "PHONE" as const,
    value: m[0],
  }));
  return identitiesFor({ email: null, phone: null }, [...emails, ...phones]);
}

// ---------- Look-alike leads (a merge is suggested, never done silently) ----------

/** Why two open leads look like one person, or null when they do not. */
export function lookAlikeReason(
  a: { contactName: string; company: string },
  b: { contactName: string; company: string },
  placeholders: { company: string; contactName: string },
): MergeSuggestion["reason"] | null {
  const name = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
  if (!name(a.contactName) || name(a.contactName) === name(placeholders.contactName)) return null;
  if (name(a.contactName) !== name(b.contactName)) return null;
  return sameCompany(a.company, b.company, placeholders.company) ? "SAME_NAME_AND_COMPANY" : null;
}

function asEnrichment(json: unknown): Enrichment {
  return json && typeof json === "object" && !Array.isArray(json) ? (json as Enrichment) : {};
}

/** The look-alike leads stored on a lead's enrichment. */
export function readMergeSuggestions(enrichment: unknown): MergeSuggestion[] {
  const value = asEnrichment(enrichment)[MERGE_SUGGESTIONS_KEY]?.value;
  if (!Array.isArray(value)) return [];
  return value.filter(
    (s): s is MergeSuggestion =>
      !!s &&
      typeof s === "object" &&
      typeof (s as MergeSuggestion).leadId === "string" &&
      typeof (s as MergeSuggestion).reason === "string",
  );
}

/** The enrichment with these suggestions added (a lead is listed once). */
export function withMergeSuggestions(
  enrichment: unknown,
  add: readonly MergeSuggestion[],
  now: Date,
): Enrichment {
  const current = readMergeSuggestions(enrichment);
  const ids = new Set(current.map((s) => s.leadId));
  const next = [...current, ...add.filter((s) => !ids.has(s.leadId) && ids.add(s.leadId))];
  return {
    ...asEnrichment(enrichment),
    [MERGE_SUGGESTIONS_KEY]: { value: next, at: now.toISOString() },
  };
}

/** The enrichment without suggestions that point at these leads (merged or no longer open). */
export function withoutMergeSuggestions(
  enrichment: unknown,
  leadIds: readonly string[],
): Enrichment {
  const e = asEnrichment(enrichment);
  const kept = readMergeSuggestions(e).filter((s) => !leadIds.includes(s.leadId));
  const { [MERGE_SUGGESTIONS_KEY]: old, ...rest } = e;
  if (!old) return rest;
  return kept.length ? { ...rest, [MERGE_SUGGESTIONS_KEY]: { ...old, value: kept } } : rest;
}

/**
 * Enrichers fill only what is empty: a value already found (or typed by a rep) is never
 * overwritten by a later one.
 */
export function fillEnrichment(current: unknown, found: Enrichment): Enrichment {
  const base = asEnrichment(current);
  const out: Record<string, EnrichedValue> = { ...base };
  for (const [field, value] of Object.entries(found)) {
    if (!(field in out)) out[field] = value;
  }
  return out;
}

export { asEnrichment };
