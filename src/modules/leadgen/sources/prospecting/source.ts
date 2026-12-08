// leadgen source `prospecting` - the run (E13-33, lead engine spec section 3). Builds searches
// from the organisation's lead profile, searches the web, reads the pages with Brutus and turns
// each named company into a Suggested WEB lead with the page as its evidence. Only this
// organisation's customers and rejections filter it (ADR-005: everything through ctx.db).
//
// With no live search configured (mock mode, or no Brave or Google key) it reads its fixtures
// instead, so a run is repeatable with the network off. In live mode, with Brutus off, pages
// cannot be read and the run ends with no leads. Never throws for one bad page or reply.

import "server-only";

import { getEnv } from "@/lib/env";
import { extractStructured } from "@/lib/llm";
import type { Extraction } from "@/lib/extraction-client";
import { getLeadProfile } from "@/modules/lead-profile/queries";
import { listSectorOptions } from "@/modules/sectors/queries";
import type { IntakeItem } from "@/modules/pipeline/intake/types";

import { PROSPECT_KIND, prospectSchema, type ProspectExtraction } from "../../ai/schemas";
import type { SourceContext } from "../types";
import {
  fixtureCandidates,
  knownCompany,
  pickFixtures,
  prospectItem,
  prospectQueries,
  prospectRef,
  type ProspectCandidate,
  type ProspectingConfig,
  type ProspectProfile,
} from "./service";

/** The longest page text sent to Brutus: the top of a page is where the news is. */
const PAGE_TEXT_MAX = 12_000;
const REJECTION_DAYS = 90;

type Read = (
  organisationId: string,
  text: string,
  url: string,
) => Promise<Extraction<ProspectExtraction> | null>;

export type ProspectingDeps = {
  /** Whether a real search provider is set up (live mode with a Brave or Google key). */
  liveSearch: () => boolean;
  read: Read;
  profile: (organisationId: string, ctx: SourceContext<ProspectingConfig>) => Promise<ProspectProfile>;
};

function hasLiveSearch(): boolean {
  const env = getEnv();
  if (env.INTEGRATION_MODE !== "live") return false;
  return Boolean(env.BRAVE_SEARCH_API_KEY || (env.GOOGLE_SEARCH_API_KEY && env.GOOGLE_SEARCH_ENGINE_ID));
}

/** The lead profile as the prospector searches with it, sectors named in the org's own words. */
export async function prospectProfile(
  organisationId: string,
  ctx: Pick<SourceContext<ProspectingConfig>, "db">,
): Promise<ProspectProfile> {
  const profile = await getLeadProfile(organisationId);
  const options = await listSectorOptions(ctx.db);
  const nameOf = new Map(options.map((o) => [o.key, o.name]));
  // Only the organisation's own sectors: a lead can only carry a sector it has.
  const sectors = profile.sectors.filter((k) => nameOf.has(k));
  return {
    sectorKeys: sectors,
    sectorNames: sectors.map((k) => nameOf.get(k) ?? k),
    towns: profile.towns,
    regions: profile.regions,
    signals: profile.signals,
    searchPhrases: profile.searchPhrases,
    buyerRoles: profile.buyerRoles,
  };
}

const DEFAULT_DEPS: ProspectingDeps = {
  liveSearch: hasLiveSearch,
  read: (organisationId, text, url) =>
    extractStructured(organisationId, {
      kind: PROSPECT_KIND,
      schema: prospectSchema,
      source: text.slice(0, PAGE_TEXT_MAX),
      refId: url,
    }),
  profile: (organisationId, ctx) => prospectProfile(organisationId, ctx),
};

/** Customers (accounts) and companies turned down in the last 90 days: never suggested again. */
async function knownCompanies(ctx: SourceContext<ProspectingConfig>): Promise<string[]> {
  const since = new Date(ctx.now.getTime() - REJECTION_DAYS * 24 * 3600_000);
  const [accounts, rejected] = await Promise.all([
    ctx.db.account.findMany({ select: { name: true } }),
    ctx.db.lead.findMany({
      where: { status: "REJECTED", updatedAt: { gte: since } },
      select: { company: true },
    }),
  ]);
  return [...accounts.map((a) => a.name), ...rejected.map((l) => l.company)];
}

/** The references this source has already suggested, so a re-run offers new companies. */
async function seenRefs(ctx: SourceContext<ProspectingConfig>, refs: string[]): Promise<Set<string>> {
  if (!refs.length) return new Set();
  const rows = await ctx.db.lead.findMany({
    where: { channelRef: { in: refs } },
    select: { channelRef: true },
  });
  return new Set(rows.flatMap((r) => (r.channelRef ? [r.channelRef] : [])));
}

/** A date written on a page ("4 December 2026", "2026-12-04"), or null. */
function parseDate(text: string | undefined): Date | null {
  if (!text) return null;
  const at = new Date(text);
  return Number.isNaN(at.getTime()) ? null : at;
}

/** One page read by Brutus as a candidate, or null when it names no company. */
export function candidateFromPage(
  page: { url: string; title: string | null; publishedAt: Date | null },
  read: Extraction<ProspectExtraction>,
): ProspectCandidate | null {
  const v = read.values;
  const company = v.companyName?.trim();
  if (!company) return null;
  const quote =
    read.fields.happening?.quote ?? read.fields.companyName?.quote ?? v.happening ?? company;
  const person = v.contactName
    ? [
        {
          name: v.contactName,
          role: v.contactRole ?? null,
          email: v.contactEmail ?? null,
          phone: v.contactPhone ?? null,
        },
      ]
    : [];
  return {
    company,
    happening: v.happening ?? quote,
    whyItFits: null,
    town: v.town ?? null,
    sectorKey: v.sector ?? null,
    url: page.url,
    title: page.title,
    quote,
    publishedAt: parseDate(v.publishedDate) ?? page.publishedAt,
    people: person,
  };
}

/** The live run: search, fetch, read, filter. Bounded by the config's caps. */
async function liveCandidates(
  ctx: SourceContext<ProspectingConfig>,
  profile: ProspectProfile,
  known: readonly string[],
  read: Read,
): Promise<ProspectCandidate[]> {
  const { config } = ctx;
  const queries = prospectQueries(profile, config);
  const pages = new Map<string, { title: string | null; publishedAt: Date | null }>();
  for (const query of queries) {
    if (pages.size >= config.maxPages) break;
    const results = await ctx.search(query, { region: "ZM", since: config.windowDays, limit: 5 });
    for (const r of results) {
      if (pages.size >= config.maxPages) break;
      if (!pages.has(r.url)) {
        pages.set(r.url, { title: r.title || null, publishedAt: parseDate(r.publishedAt ?? undefined) });
      }
    }
  }
  const out: ProspectCandidate[] = [];
  for (const [url, meta] of pages) {
    if (out.length >= config.maxLeads) break;
    const fetched = await ctx.fetch(url);
    if (!fetched.ok || !fetched.page.text.trim()) continue;
    ctx.usage.aiCalls += 1;
    const found = await read(ctx.organisationId, fetched.page.text, url);
    if (!found) continue;
    const c = candidateFromPage(
      { url: fetched.page.finalUrl || url, title: fetched.page.title ?? meta.title, publishedAt: meta.publishedAt },
      found,
    );
    if (!c || knownCompany(c.company, known)) continue;
    if (out.some((o) => o.company.toLowerCase() === c.company.toLowerCase())) continue;
    out.push(c);
  }
  return out;
}

/** The run, with replaceable parts for tests. */
export async function runProspecting(
  ctx: SourceContext<ProspectingConfig>,
  deps: ProspectingDeps = DEFAULT_DEPS,
): Promise<IntakeItem[]> {
  const profile = await deps.profile(ctx.organisationId, ctx);
  const known = await knownCompanies(ctx);
  let candidates: ProspectCandidate[];
  if (ctx.mode === "mock" || !deps.liveSearch()) {
    const all = fixtureCandidates(ctx.fixtures.items, ctx.now);
    const seen = await seenRefs(ctx, all.map(prospectRef));
    candidates = pickFixtures(all, profile, { known, refs: seen }, ctx.config.maxLeads);
  } else {
    candidates = await liveCandidates(ctx, profile, known, deps.read);
  }
  return candidates.map((c) =>
    prospectItem(c, {
      now: ctx.now,
      windowDays: ctx.config.windowDays,
      signals: profile.signals,
      sectorKeys: profile.sectorKeys,
    }),
  );
}

export const run = (ctx: SourceContext<ProspectingConfig>) => runProspecting(ctx);
