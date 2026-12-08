// leadgen source `prospecting` - the rules (E13-33, lead engine spec section 3). Pure functions:
// the search phrases built from the lead profile, the confidence table, the filters, the fixture
// pick and the item a candidate becomes. source.ts does the searching, fetching and reading.

import { LeadChannel } from "@prisma/client";
import { z } from "zod";

import type { IntakeItem } from "@/modules/pipeline/intake/types";

import { normaliseCompanyName, sameCompany } from "../../service";
import type { Enrichment } from "../../types";

import {
  PROSPECTING_CAMPAIGN,
  PROSPECTING_KEY,
  type ProspectingConfig,
} from "./config";

export {
  PROSPECTING_CAMPAIGN,
  PROSPECTING_DEFAULT_CONFIG,
  PROSPECTING_INTERVAL_MINUTES,
  PROSPECTING_KEY,
  prospectingConfigSchema,
  type ProspectingConfig,
} from "./config";

/** The parts of the lead profile the prospector searches with, sectors already as names. */
export type ProspectProfile = {
  sectorKeys: readonly string[];
  sectorNames: readonly string[];
  towns: readonly string[];
  regions: readonly string[];
  signals: readonly string[];
  searchPhrases: readonly string[];
  buyerRoles: readonly string[];
};

const clean = (s: string) => s.trim().replace(/\s+/g, " ");
const unique = (items: readonly string[]) => {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    const item = clean(raw);
    const key = item.toLowerCase();
    if (item && !seen.has(key)) {
      seen.add(key);
      out.push(item);
    }
  }
  return out;
};

/**
 * The searches for one run, most specific first: the organisation's own phrases, then each
 * signal for each sector, in a place. Capped at `max`. Empty when the profile has nothing to
 * search for: the run then ends with no leads.
 */
export function prospectQueries(
  profile: ProspectProfile,
  config: Pick<ProspectingConfig, "searchPhrases" | "regions" | "maxSearches">,
): string[] {
  const places = unique([...profile.towns, ...profile.regions, ...config.regions]);
  const place = (i: number) => (places.length ? ` ${places[i % places.length]}` : " Zambia");
  const phrases = unique([...config.searchPhrases, ...profile.searchPhrases]);
  const signals = unique(profile.signals);
  const sectors = unique(profile.sectorNames);
  const out: string[] = phrases.map((p, i) => `${p}${place(i)}`);
  let i = 0;
  for (const sector of sectors.length ? sectors : [""]) {
    for (const signal of signals.length ? signals : ["expansion"]) {
      if (!sector && !signals.length) continue;
      out.push(clean(`${sector} ${signal}${place(i)}`));
      i += 1;
    }
  }
  return unique(out).slice(0, Math.max(0, config.maxSearches));
}

/** What a page or fixture says about one company. */
export type ProspectCandidate = {
  company: string;
  /** What is happening there, in the page's words. */
  happening: string;
  /** Why it matters for what the organisation sells. */
  whyItFits: string | null;
  town: string | null;
  sectorKey: string | null;
  url: string;
  title: string | null;
  /** The words on the page the lead rests on. */
  quote: string;
  publishedAt: Date | null;
  /** Public business contacts named on the page. */
  people: readonly ProspectPerson[];
};
export type ProspectPerson = {
  name: string;
  role: string | null;
  email: string | null;
  phone: string | null;
};

/**
 * The confidence table (spec section 4): what a candidate has, and what each is worth. A
 * candidate with no named company is never a lead, so it scores nothing at all.
 */
export const PROSPECT_CONFIDENCE = {
  namedCompany: 40,
  datedInWindow: 25,
  matchedSignal: 25,
  namedContact: 10,
} as const;

export function prospectConfidence(c: {
  namedCompany: boolean;
  datedInWindow: boolean;
  matchedSignal: boolean;
  namedContact: boolean;
}): number {
  if (!c.namedCompany) return 0;
  let total = PROSPECT_CONFIDENCE.namedCompany;
  if (c.datedInWindow) total += PROSPECT_CONFIDENCE.datedInWindow;
  if (c.matchedSignal) total += PROSPECT_CONFIDENCE.matchedSignal;
  if (c.namedContact) total += PROSPECT_CONFIDENCE.namedContact;
  return Math.min(100, total);
}

/** Whether a date is within the last `days` days of `now` (not in the future either). */
export function withinWindow(at: Date | null, now: Date, days: number): boolean {
  if (!at) return false;
  const age = now.getTime() - at.getTime();
  return age >= -24 * 3600_000 && age <= days * 24 * 3600_000;
}

const words = (s: string) =>
  s
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 3);

/** Whether the text names one of the profile's signals (any of its longer words). */
export function matchesSignal(text: string, signals: readonly string[]): boolean {
  const have = new Set(words(text));
  return signals.some((signal) => {
    const ws = words(signal);
    return ws.length > 0 && ws.some((w) => have.has(w));
  });
}

/** A company already a customer (an account) or turned down in the last 90 days adds nothing. */
export function knownCompany(company: string, known: readonly string[]): boolean {
  if (!normaliseCompanyName(company)) return true;
  return known.some((k) => sameCompany(company, k));
}

/** How well a fixture candidate fits the profile: sector, place, then signal. */
export function profileMatch(c: ProspectCandidate, profile: ProspectProfile): number {
  let score = 0;
  const sectorKeys = new Set(profile.sectorKeys.map((k) => k.toUpperCase()));
  if (c.sectorKey && sectorKeys.has(c.sectorKey.toUpperCase())) score += 4;
  const text = `${c.happening} ${c.whyItFits ?? ""} ${c.title ?? ""}`;
  if (profile.sectorNames.some((n) => matchesSignal(text, [n]))) score += 2;
  const places = [...profile.towns, ...profile.regions].map((p) => p.toLowerCase());
  if (c.town && places.some((p) => p.includes(c.town!.toLowerCase()))) score += 2;
  if (matchesSignal(text, profile.signals)) score += 1;
  return score;
}

/** A fixture candidate as stored in fixtures/candidates.json. */
export const fixtureCandidateSchema = z.object({
  company: z.string().min(1),
  happening: z.string().min(1),
  whyItFits: z.string().nullable().default(null),
  town: z.string().nullable().default(null),
  sectorKey: z.string().nullable().default(null),
  url: z.string().url(),
  title: z.string().nullable().default(null),
  quote: z.string().min(1),
  daysAgo: z.number().int().min(0),
  people: z
    .array(
      z.object({
        name: z.string().min(1),
        role: z.string().nullable().default(null),
        email: z.string().nullable().default(null),
        phone: z.string().nullable().default(null),
      }),
    )
    .default([]),
});

/** The fixture candidates, dated against `now`. Bad rows are left out, never thrown. */
export function fixtureCandidates(raw: unknown, now: Date): ProspectCandidate[] {
  const list = Array.isArray(raw) ? raw : [];
  return list.flatMap((row) => {
    const parsed = fixtureCandidateSchema.safeParse(row);
    if (!parsed.success) return [];
    const { daysAgo, ...rest } = parsed.data;
    return [{ ...rest, publishedAt: new Date(now.getTime() - daysAgo * 24 * 3600_000) }];
  });
}

/**
 * The fixture candidates for this run: best profile fit first (ties keep file order), without
 * companies already known or already suggested, at most `max`.
 */
export function pickFixtures(
  all: readonly ProspectCandidate[],
  profile: ProspectProfile,
  skip: { known: readonly string[]; refs: ReadonlySet<string> },
  max: number,
): ProspectCandidate[] {
  return all
    .map((c, i) => ({ c, i, score: profileMatch(c, profile) }))
    .filter(({ c }) => !knownCompany(c.company, skip.known) && !skip.refs.has(prospectRef(c)))
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .slice(0, Math.max(0, max))
    .map(({ c }) => c);
}

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60);

/** The lead's reference: the same company from the same page is never suggested twice. */
export function prospectRef(c: Pick<ProspectCandidate, "company" | "url">): string {
  return `${PROSPECTING_KEY}:${slug(c.company)}:${slug(c.url.replace(/^https?:\/\//, ""))}`;
}

/** "Every week", "Every day", "Every 6 hours": the schedule in words. */
export function scheduleLabel(minutes: number | null): string {
  if (!minutes || minutes <= 0) return "Only when you search";
  const week = 7 * 24 * 60;
  const day = 24 * 60;
  if (minutes % week === 0) return minutes === week ? "Every week" : `Every ${minutes / week} weeks`;
  if (minutes % day === 0) return minutes === day ? "Every day" : `Every ${minutes / day} days`;
  if (minutes % 60 === 0) return minutes === 60 ? "Every hour" : `Every ${minutes / 60} hours`;
  return `Every ${minutes} minutes`;
}

/** The intake item a candidate becomes: a Suggested WEB lead with the page as its evidence. */
export function prospectItem(
  c: ProspectCandidate,
  ctx: { now: Date; windowDays: number; signals: readonly string[]; sectorKeys: readonly string[] },
): IntakeItem {
  const lead = c.people[0] ?? null;
  const at = ctx.now.toISOString();
  const confidence = prospectConfidence({
    namedCompany: Boolean(normaliseCompanyName(c.company)),
    datedInWindow: withinWindow(c.publishedAt, ctx.now, ctx.windowDays),
    matchedSignal: matchesSignal(`${c.happening} ${c.quote}`, ctx.signals),
    namedContact: Boolean(lead),
  });
  const enrichment: Enrichment = {};
  const found = (value: unknown) => ({ value, url: c.url, quote: c.quote.slice(0, 280), at });
  enrichment.whatIsHappening = found(c.happening);
  if (c.whyItFits) enrichment.whyItFits = found(c.whyItFits);
  if (c.town) enrichment.town = found(c.town);
  if (c.people.length) {
    enrichment.people = found(
      c.people.map((p) =>
        [p.name, p.role, p.email, p.phone].filter((v): v is string => Boolean(v)).join(", "),
      ),
    );
  }
  const sectors = new Set(ctx.sectorKeys.map((k) => k.toUpperCase()));
  return {
    channel: LeadChannel.WEB,
    channelRef: prospectRef(c),
    sourceKey: PROSPECTING_KEY,
    campaign: PROSPECTING_CAMPAIGN,
    company: c.company,
    contactName: lead?.name ?? null,
    email: lead?.email ?? null,
    phone: lead?.phone ?? null,
    sector: c.sectorKey && sectors.has(c.sectorKey.toUpperCase()) ? c.sectorKey : null,
    message: [c.happening, c.whyItFits ? `Why it fits: ${c.whyItFits}` : null]
      .filter(Boolean)
      .join("\n\n"),
    confidence,
    evidence: [
      {
        url: c.url,
        title: c.title,
        snippet: c.quote,
        kind: "ARTICLE",
        capturedAt: c.publishedAt ?? ctx.now,
      },
    ],
    enrichment,
    raw: { source: PROSPECTING_KEY, url: c.url, town: c.town, people: c.people },
  };
}
