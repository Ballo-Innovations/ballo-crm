// leadgen module - pure rules of the lead engine intake (E13-03). No database, no network.
// Unit-tested in service.test.ts. Rules are tables in code (review-first, legal suffixes,
// inbound channels), not scattered ifs.

import {
  LeadChannel,
  LeadKind,
  type ChannelProvider,
  type IdentityKind,
  type LeadLawfulBasis,
  type LeadSourceRunStatus,
  type LeadStatus,
  type LeadTriage,
  type Plan,
  type Prisma,
  type Role,
} from "@prisma/client";

import { PLANS, leadSourcePlanNeeded, planIncludesLeadSource } from "@/lib/plans";
import { scopeFor } from "@/lib/rbac";
import { normalizePhone } from "@/modules/accounts/phone";
import type { IntakeOutcome } from "@/modules/pipeline/intake/types";

import { ZAMBIAN_TOWNS } from "./ai/service";
import { SOURCES, sourceDefinition } from "./sources/registry";
import type { AnySourceDefinition } from "./sources/types";

import {
  CONFIDENCE_BANDS,
  DEFAULT_THRESHOLD,
  REVIEW_PAGE_SIZE,
  type ConfidenceBand,
  type EnrichedField,
  type ReviewListParams,
  type SourceStatus,
  EVIDENCE_MAX,
  MERGE_SUGGESTIONS_KEY,
  MESSAGE_BODY_MAX,
  TRIAGE_KEY,
  TRIAGE_LABEL,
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

/**
 * Whether a source's leads are always Suggested (spec section 3), read from the source registry
 * (E13-04), the one place a source's review-first rule lives. Unknown keys are not.
 */
export function isReviewFirst(sourceKey: string | null | undefined): boolean {
  return sourceDefinition(sourceKey)?.reviewFirst === true;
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

// ---------- Sources: whether and when they run (E13-04) ----------

/** Why a source did not run. Shown on the Lead sources page (E13-09). */
export type SourceSkipReason = "UNKNOWN" | "NOT_BUILT" | "NEEDS_UPGRADE" | "DISABLED" | "WEBHOOK";

/** The parts of a LeadSource row the run rules read. */
export type SourceRowState = {
  key: string;
  enabled: boolean;
  intervalMinutes: number | null;
  lastRunAt: Date | null;
};

/**
 * Null when the source can run now for this organisation, else why not, in this order: a key
 * the engine does not know, a source not built yet, one the plan does not include, one the
 * organisation has not switched on, and a webhook source (its items arrive on their own).
 */
export function sourceSkipReason(
  def: AnySourceDefinition | undefined,
  row: Pick<SourceRowState, "enabled"> | null | undefined,
  plan: Plan,
): SourceSkipReason | null {
  if (!def) return "UNKNOWN";
  if (!def.built) return "NOT_BUILT";
  if (!planIncludesLeadSource(plan, def.plan)) return "NEEDS_UPGRADE";
  if (!row?.enabled) return "DISABLED";
  if (def.mode === "webhook") return "WEBHOOK";
  return null;
}

/** The sentence stored on a skipped run. */
export function skipMessage(reason: SourceSkipReason, def?: AnySourceDefinition): string {
  switch (reason) {
    case "UNKNOWN":
      return "There is no source with this key.";
    case "NOT_BUILT":
      return "This source is not built yet.";
    case "NEEDS_UPGRADE":
      return `This source needs the ${PLANS[leadSourcePlanNeeded(def?.plan ?? "GROWTH")].name} plan.`;
    case "DISABLED":
      return "This source is switched off.";
    case "WEBHOOK":
      return "This source receives its leads by webhook; there is nothing to run.";
  }
}

/** Minutes between runs: the organisation's own setting, else the source's default. */
export function sourceInterval(def: AnySourceDefinition, row: SourceRowState): number | null {
  if (def.mode === "webhook") return null;
  const own = row.intervalMinutes;
  return own && own > 0 ? own : def.defaultIntervalMinutes;
}

/** Whether a poll or internal source is due: never run, or its interval has passed. */
export function sourceDue(def: AnySourceDefinition, row: SourceRowState, now: Date): boolean {
  const minutes = sourceInterval(def, row);
  if (minutes === null) return false;
  if (!row.lastRunAt) return true;
  return now.getTime() - row.lastRunAt.getTime() >= minutes * 60_000;
}

/**
 * One organisation's tick: the keys to run now (enabled, built, in the plan, due), and the
 * enabled ones its plan does not include, which are marked as needing an upgrade instead.
 */
export function sourcesToRun(
  rows: readonly SourceRowState[],
  plan: Plan,
  now: Date,
  lookup: (key: string) => AnySourceDefinition | undefined = sourceDefinition,
): { run: string[]; needsUpgrade: string[] } {
  const run: string[] = [];
  const needsUpgrade: string[] = [];
  for (const row of rows) {
    const def = lookup(row.key);
    const reason = sourceSkipReason(def, row, plan);
    if (reason === "NEEDS_UPGRADE" && row.enabled) needsUpgrade.push(row.key);
    if (reason === null && def && sourceDue(def, row, now)) run.push(row.key);
  }
  return { run, needsUpgrade };
}

/** The LeadSource row a new organisation starts with: built webhook channels on, the rest off. */
export function sourceTemplate(def: AnySourceDefinition): {
  key: string;
  enabled: boolean;
  config: unknown;
} {
  return { key: def.key, enabled: def.built && def.mode === "webhook", config: def.defaultConfig };
}

/** Every source's starting row, in registry order. */
export function sourceTemplates(defs: readonly AnySourceDefinition[] = SOURCES) {
  return defs.map(sourceTemplate);
}

/** The counts on a LeadSourceRun. */
export type RunCounts = {
  fetched: number;
  created: number;
  suggested: number;
  merged: number;
  duplicate: number;
  suppressed: number;
  rejected: number;
};

export const ZERO_COUNTS: RunCounts = {
  fetched: 0,
  created: 0,
  suggested: 0,
  merged: 0,
  duplicate: 0,
  suppressed: 0,
  rejected: 0,
};

/**
 * What ingestLead did with each item, as run counts. A new lead counts as created, suggested or
 * rejected by its status; joining an open lead or an existing contact counts as merged; an item
 * seen before is a duplicate; one ingestLead refused (or that failed) is rejected.
 */
export function tallyOutcomes(
  fetched: number,
  outcomes: readonly (IntakeOutcome | "FAILED")[],
): RunCounts {
  const counts = { ...ZERO_COUNTS, fetched };
  for (const out of outcomes) {
    if (out === "FAILED" || out.kind === "REJECTED") counts.rejected += 1;
    else if (out.kind === "DUPLICATE") counts.duplicate += 1;
    else if (out.kind === "SUPPRESSED") counts.suppressed += 1;
    else if (out.kind === "MERGED" || out.kind === "EXISTING_CONTACT") counts.merged += 1;
    else if (out.status === "SUGGESTED") counts.suggested += 1;
    else if (out.status === "REJECTED") counts.rejected += 1;
    else counts.created += 1;
  }
  return counts;
}

/** The status a run ends with, from whether the source failed. */
export function runStatus(error: string | null): Extract<LeadSourceRunStatus, "OK" | "FAILED"> {
  return error ? "FAILED" : "OK";
}

/** An error as a short line for the run log. */
export function runError(err: unknown): string {
  const text = err instanceof Error ? err.message : String(err);
  return (text.trim() || "The source failed.").slice(0, 500);
}

/** A unit of work for `runCapped`, tagged with the group (organisation) it belongs to. */
export type CappedTask<T> = { group: string; run: () => Promise<T> };

/**
 * Runs tasks with at most `global` running at once and at most `perGroup` per group, taking
 * the groups in turn (one task of each, then the second of each...) so a group with many tasks
 * cannot starve the others. A task that throws is reported as rejected and does not stop the
 * rest. Results come back in the order the tasks were given.
 */
export function runCapped<T>(
  tasks: readonly CappedTask<T>[],
  caps: { global: number; perGroup: number },
): Promise<PromiseSettledResult<T>[]> {
  const global = Math.max(1, caps.global);
  const perGroup = Math.max(1, caps.perGroup);
  const results: PromiseSettledResult<T>[] = new Array(tasks.length);
  if (!tasks.length) return Promise.resolve(results);

  // Round-robin order across groups.
  const byGroup = new Map<string, number[]>();
  tasks.forEach((t, i) => byGroup.set(t.group, [...(byGroup.get(t.group) ?? []), i]));
  const pending: number[] = [];
  for (let round = 0; pending.length < tasks.length; round += 1) {
    for (const ids of byGroup.values()) if (ids[round] !== undefined) pending.push(ids[round]!);
  }

  const active = new Map<string, number>();
  let running = 0;
  let done = 0;
  return new Promise((resolve) => {
    const pump = () => {
      for (let i = 0; i < pending.length && running < global;) {
        const index = pending[i]!;
        const { group, run } = tasks[index]!;
        if ((active.get(group) ?? 0) >= perGroup) {
          i += 1;
          continue;
        }
        pending.splice(i, 1);
        running += 1;
        active.set(group, (active.get(group) ?? 0) + 1);
        Promise.resolve()
          .then(run)
          .then(
            (value): PromiseSettledResult<T> => ({ status: "fulfilled", value }),
            (reason: unknown): PromiseSettledResult<T> => ({ status: "rejected", reason }),
          )
          .then((settled) => {
            results[index] = settled;
            running -= 1;
            active.set(group, (active.get(group) ?? 1) - 1);
            done += 1;
            if (done === tasks.length) resolve(results);
            else pump();
          });
      }
    };
    pump();
  });
}

// ---------- The review queue on /leads (E13-08) ----------

const LEAD_KINDS = Object.values(LeadKind);
const LEAD_CHANNEL_VALUES = Object.values(LeadChannel);

type RawParams = Record<string, string | string[] | undefined>;

const firstOf = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** "a,b" or ["a", "b"] -> the values that are allowed, each once, in the given order. */
function listOf<T extends string>(v: string | string[] | undefined, allowed: readonly T[]): T[] {
  const given = (Array.isArray(v) ? v.join(",") : (v ?? "")).split(",").map((s) => s.trim());
  return allowed.filter((a) => given.includes(a));
}

function positive(v: string | undefined, fallback: number, max = 10_000): number {
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 ? Math.min(n, max) : fallback;
}

/** The queue's state from the URL. Unknown values are dropped, so an old link still opens. */
export function parseReviewParams(raw: RawParams): ReviewListParams {
  const view = firstOf(raw.view);
  return {
    view: view === "rejected" ? "rejected" : "suggested",
    q: (firstOf(raw.q) ?? "").trim().slice(0, 100),
    source: listOf(
      raw.source,
      SOURCES.map((s) => s.key),
    ),
    kind: listOf(raw.kind, LEAD_KINDS),
    channel: listOf(raw.channel, LEAD_CHANNEL_VALUES),
    confidence: listOf(raw.confidence, CONFIDENCE_BANDS),
    page: positive(firstOf(raw.page), 1),
    pageSize: positive(firstOf(raw.pageSize), REVIEW_PAGE_SIZE, 100),
  };
}

/** The queue's state as URL params; defaults are left out. */
export function reviewParamsToQuery(p: ReviewListParams): Record<string, string> {
  const out: Record<string, string> = { view: p.view };
  if (p.q) out.q = p.q;
  if (p.source.length) out.source = p.source.join(",");
  if (p.kind.length) out.kind = p.kind.join(",");
  if (p.channel.length) out.channel = p.channel.join(",");
  if (p.confidence.length) out.confidence = p.confidence.join(",");
  if (p.page !== 1) out.page = String(p.page);
  if (p.pageSize !== REVIEW_PAGE_SIZE) out.pageSize = String(p.pageSize);
  return out;
}

/** The confidence range of each band (inclusive). A lead with no confidence is in none. */
export const CONFIDENCE_RANGE: Record<ConfidenceBand, { gte: number; lte: number }> = {
  HIGH: { gte: 70, lte: 100 },
  MEDIUM: { gte: 40, lte: 69 },
  LOW: { gte: 0, lte: 39 },
};

export function confidenceBand(confidence: number | null | undefined): ConfidenceBand | null {
  if (typeof confidence !== "number") return null;
  return (
    CONFIDENCE_BANDS.find((b) => {
      const r = CONFIDENCE_RANGE[b];
      return confidence >= r.gte && confidence <= r.lte;
    }) ?? null
  );
}

/**
 * Who reviews which suggestions: managers and admins every one; a rep the ones that are theirs
 * or unassigned; anyone who cannot change leads, none.
 */
export function reviewScope(user: { id: string; role: Role }): Prisma.LeadWhereInput {
  const scope = scopeFor(user.role, "records.edit");
  if (scope === "all") return {};
  if (scope === "own") return { OR: [{ ownerId: user.id }, { ownerId: null }] };
  return { id: { in: [] } };
}

/** The lead's enriched fields with where each came from; the merge suggestions are not one. */
export function enrichedFields(enrichment: unknown): EnrichedField[] {
  return Object.entries(asEnrichment(enrichment))
    .filter(([field]) => field !== MERGE_SUGGESTIONS_KEY && field !== TRIAGE_KEY)
    .flatMap(([field, v]) => {
      if (!v || typeof v !== "object") return [];
      const value = displayValue((v as EnrichedValue).value);
      if (!value) return [];
      const str = (x: unknown) => (typeof x === "string" && x.trim() ? x : null);
      return [
        {
          field,
          value,
          url: str(v.url),
          quote: str(v.quote),
          at: str(v.at),
        },
      ];
    });
}

function displayValue(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (Array.isArray(v)) return v.map(displayValue).filter(Boolean).join(", ");
  if (typeof v === "object") return JSON.stringify(v);
  return String(v).trim();
}

/** The source's name for the queue, from the registry; its key when the engine does not know it. */
export function sourceLabel(key: string | null | undefined): string | null {
  if (!key) return null;
  return sourceDefinition(key)?.label ?? key;
}

// ---------- The Lead sources page (E13-09) ----------

/**
 * The provider account a source receives through (E13-05 connects them). A source that needs
 * one is "not set up" until the organisation has connected it.
 */
export const SOURCE_PROVIDER: Readonly<Record<string, ChannelProvider>> = {
  whatsapp: "WHATSAPP",
  "facebook-messenger": "FACEBOOK",
  "meta-lead-ads": "FACEBOOK",
  "meta-comments": "FACEBOOK",
  "instagram-dm": "INSTAGRAM",
  "linkedin-lead-forms": "LINKEDIN",
  "linkedin-companies": "LINKEDIN",
  "tiktok-leads": "TIKTOK",
  x: "X",
  "google-ads-leads": "GOOGLE_ADS",
  mailbox: "MAILBOX",
  calendar: "CALENDAR",
  telephony: "TELEPHONY",
};

/**
 * How a source stands for the organisation, checked in this order: not built yet, not in the
 * plan, not set up (its provider account or webhook secret is missing), switched off, its last
 * run failed, or on.
 */
export function sourceStatus(
  def: AnySourceDefinition,
  row: { enabled: boolean; lastStatus: string | null },
  plan: Plan,
  setUp: boolean,
): SourceStatus {
  if (!def.built) return "NOT_BUILT";
  if (!planIncludesLeadSource(plan, def.plan)) return "NEEDS_UPGRADE";
  if (!setUp) return "NOT_SET_UP";
  if (!row.enabled) return "OFF";
  if (row.lastStatus === "FAILED") return "FAILING";
  return "ON";
}

/**
 * When a switched-on poll or internal source runs next: its interval after the last run, or at
 * the next tick when it is due or has never run. Null for a webhook source or one that is off.
 */
export function nextRunAt(
  def: AnySourceDefinition,
  row: SourceRowState,
  status: SourceStatus,
  now: Date,
): Date | null {
  if (status !== "ON" && status !== "FAILING") return null;
  const minutes = sourceInterval(def, row);
  if (minutes === null) return null;
  if (!row.lastRunAt) return now;
  const next = new Date(row.lastRunAt.getTime() + minutes * 60_000);
  return next < now ? now : next;
}

/** The setup steps of the webhook sources, a table in code. Others get the general steps. */
const SETUP_STEPS: Readonly<Record<string, readonly string[]>> = {
  "web-form": [
    "Link your website's contact page to your public enquiry form, or post your own form's answers to the address below with an API key.",
    "Each enquiry becomes a new lead with the message in its notes.",
  ],
  email: [
    "In Settings, Integrations, make the inbound email webhook secret.",
    "Ask your email provider to forward inbound mail to the address below, signed with that secret.",
  ],
  sms: [
    "SMS replies arrive through BalloAds. In Settings, Integrations, make the BalloAds webhook secret.",
    "Give BalloAds the address below as its callback.",
  ],
  api: [
    "Make an API key in Settings, API keys.",
    "Post each lead to the address below with the key in the Authorization header.",
  ],
};

const GENERAL_STEPS = [
  "Connect the account the leads arrive on, below under Channel accounts.",
  "Give the provider the callback address below.",
  "Turn the source on. Its first lead shows here as the last run.",
];

/** Where a webhook source's calls go and how to set it up; null for other sources. */
export function sourceSetup(
  def: AnySourceDefinition,
  urls: { appUrl: string; slug: string; emailWebhook: string | null; smsWebhook: string | null },
): { callbackUrl: string | null; steps: string[] } | null {
  if (def.mode !== "webhook") return null;
  const base = urls.appUrl.replace(/\/+$/, "");
  const callbackUrl =
    def.key === "web-form"
      ? `${base}/enquiry?org=${urls.slug}`
      : def.key === "api"
        ? `${base}/api/v1/leads/intake`
        : def.key === "email"
          ? urls.emailWebhook
          : def.key === "sms"
            ? urls.smsWebhook
            : `${base}/api/v1/webhooks/leads/${def.key}?org=${urls.slug}`;
  return { callbackUrl, steps: [...(SETUP_STEPS[def.key] ?? GENERAL_STEPS)] };
}

/** The first moment of the UTC day and month `now` is in (allowances are per UTC day). */
export function usageWindows(now: Date): { day: Date; month: Date } {
  return {
    day: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())),
    month: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)),
  };
}

// ---------- Triage (E13-28, spec section 1 step 5) ----------

export { TRIAGE_KEY, TRIAGE_LABEL };

/**
 * Channels whose items are messages a person wrote to us, so they are triaged. Forms (website,
 * ad, LinkedIn and TikTok lead forms, events, referrals), imports, hand-entered leads, the API and
 * every poll or internal source skip triage: their items are submissions or signals, not messages.
 */
export const TRIAGED_CHANNELS: ReadonlySet<LeadChannel> = new Set<LeadChannel>([
  LeadChannel.EMAIL,
  LeadChannel.SMS,
  LeadChannel.WHATSAPP,
  LeadChannel.FACEBOOK,
  LeadChannel.INSTAGRAM,
  LeadChannel.X,
  LeadChannel.CHAT,
  LeadChannel.PHONE,
]);

/**
 * What each label does: a sales enquiry carries on; everything else is kept as Rejected with its
 * label as the reason, so nothing is lost and a manager can restore it. Support from a known
 * account is also logged on that account as an engagement event.
 */
export const TRIAGE_OUTCOME: Record<
  LeadTriage,
  { carryOn: boolean; logOnAccount: boolean; reasonOnAccount?: string }
> = {
  SALES: { carryOn: true, logOnAccount: false },
  SUPPORT: {
    carryOn: false,
    logOnAccount: true,
    reasonOnAccount: "Support request, logged on the account",
  },
  SUPPLIER: { carryOn: false, logOnAccount: false },
  JOB_SEEKER: { carryOn: false, logOnAccount: false },
  SPAM: { carryOn: false, logOnAccount: false },
};

export type TriageOutcome = {
  /** The reason to reject the lead with; null when it carries on. */
  reject: string | null;
  /** Whether to log the message on the lead's account as an engagement event. */
  logOnAccount: boolean;
};

/** The outcome-table row for a label, for a lead linked (or not) to an account. */
export function triageOutcome(
  label: LeadTriage,
  lead: { accountId: string | null },
): TriageOutcome {
  const row = TRIAGE_OUTCOME[label];
  if (row.carryOn) return { reject: null, logOnAccount: false };
  const onAccount = row.logOnAccount && !!lead.accountId;
  return {
    reject: onAccount && row.reasonOnAccount ? row.reasonOnAccount : TRIAGE_LABEL[label],
    logOnAccount: onAccount,
  };
}

/**
 * The words to triage: every inbound message of a new-business lead on a message channel, in
 * order. Null when the lead skips triage (a form, an import, a found signal, an internal lead)
 * or has nothing inbound to read.
 */
export function triageText(lead: {
  channel: LeadChannel;
  kind: LeadKind;
  messages: readonly { direction: "IN" | "OUT"; body: string }[];
}): string | null {
  if (lead.kind !== LeadKind.NEW_BUSINESS || !TRIAGED_CHANNELS.has(lead.channel)) return null;
  const text = lead.messages
    .filter((m) => m.direction === "IN")
    .map((m) => m.body.trim())
    .filter(Boolean)
    .join("\n");
  return text || null;
}

const TRIAGE_VALUES = new Set<string>(Object.keys(TRIAGE_LABEL));

/** The label a lead was triaged with and the words that decided it; null when never triaged. */
export function readTriage(
  enrichment: unknown,
): { label: LeadTriage; quote: string | null } | null {
  const v = asEnrichment(enrichment)[TRIAGE_KEY];
  if (!v || typeof v.value !== "string" || !TRIAGE_VALUES.has(v.value)) return null;
  const quote = typeof v.quote === "string" && v.quote.trim() ? v.quote : null;
  return { label: v.value as LeadTriage, quote };
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The first of `phrases` in the text as a whole word, as written there, with its phrase. */
function firstPhrase<T>(
  text: string,
  phrases: readonly { phrase: string; item: T }[],
): { item: T; quote: string } | null {
  let best: { at: number; item: T; quote: string } | null = null;
  for (const { phrase, item } of phrases) {
    const p = phrase.trim();
    if (!p) continue;
    const m = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(p)}(?![\\p{L}\\p{N}])`, "iu").exec(text);
    if (m && (!best || m.index < best.at)) best = { at: m.index, item, quote: m[0] };
  }
  return best && { item: best.item, quote: best.quote };
}

/** The town a message names: a Zambian town or one of the organisation's own, as written. */
export function townByRules(
  text: string,
  ownTowns: readonly string[],
): { value: string; quote: string } | null {
  const towns = [...new Set([...ownTowns, ...ZAMBIAN_TOWNS])];
  const hit = firstPhrase(
    text,
    towns.map((t) => ({ phrase: t, item: t })),
  );
  return hit && { value: hit.item, quote: hit.quote };
}

/** The service a message asks for: one of the organisation's products, by name or code. */
export function serviceByRules(
  text: string,
  products: readonly { code: string; name: string }[],
): { value: string; quote: string } | null {
  const hit = firstPhrase(
    text,
    products.flatMap((p) => [
      { phrase: p.name, item: p.name },
      { phrase: p.code, item: p.name },
    ]),
  );
  return hit && { value: hit.item, quote: hit.quote };
}
