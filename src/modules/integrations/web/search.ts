// integrations module - web search for the lead engine (E13-07). Brave Search first, Google
// Programmable Search as the fallback, the fixture mock when neither is configured or in mock
// mode. `createWebSearch` adds the per-scope (organisation) daily cache and cap, logs every
// provider call to IntegrationLog and never throws.

import { getEnv } from "@/lib/env";

import { createFetchHttpClient } from "../http";
import { prismaLogWriter } from "../log";
import { IntegrationError, toFailure } from "../service";
import {
  DEFAULT_TIMEOUT_MS,
  LOG_DIRECTION,
  LOG_STATUS,
  WEB_LOG_ADAPTER,
  type HttpClient,
  type IntegrationLogWriter,
  type IntegrationMode,
} from "../types";
import { SEARCH_FIXTURES } from "./fixtures/search-results";
import {
  createDailyQuota,
  dedupeResults,
  normaliseQuery,
  searchCacheKey,
  type DailyQuota,
} from "./service";
import type {
  SearchOptions,
  SearchOutcome,
  SearchProvider,
  SearchResult,
  WebSearchAdapter,
} from "./types";

const MAX_LIMIT = 20;
const limitOf = (opts: SearchOptions) => Math.min(Math.max(opts.limit ?? 10, 1), MAX_LIMIT);

const stripTags = (s: string) => s.replace(/<[^>]+>/g, "").trim();

function asRecord(v: unknown): Record<string, unknown> | null {
  return typeof v === "object" && v !== null && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;
}

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);

function httpError(provider: string, status: number): IntegrationError {
  return new IntegrationError("HTTP", `${provider} answered ${status}.`, status);
}

function unreadable(provider: string): IntegrationError {
  return new IntegrationError(
    "INVALID_RESPONSE",
    `${provider} sent a reply that could not be read.`,
  );
}

type AdapterOpts = { http: HttpClient; timeoutMs?: number };

/** Brave Search API: GET /res/v1/web/search with the X-Subscription-Token header. */
export class BraveSearchAdapter implements WebSearchAdapter {
  readonly provider = "brave" as const;
  constructor(private readonly opts: AdapterOpts & { apiKey: string }) {}

  async search(query: string, opts: SearchOptions): Promise<SearchResult[]> {
    const url = new URL("https://api.search.brave.com/res/v1/web/search");
    url.searchParams.set("q", query);
    url.searchParams.set("count", String(limitOf(opts)));
    if (opts.region) url.searchParams.set("country", opts.region.toLowerCase());
    if (opts.since) url.searchParams.set("freshness", braveFreshness(opts.since));
    const res = await this.opts.http({
      method: "GET",
      url: url.toString(),
      headers: { "X-Subscription-Token": this.opts.apiKey },
      timeoutMs: this.opts.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    });
    if (res.status >= 400) throw httpError("Brave", res.status);
    const web = asRecord(asRecord(res.body)?.web);
    const results = web ? web.results : [];
    if (!Array.isArray(results)) throw unreadable("Brave");
    return results.flatMap((r): SearchResult[] => {
      const rec = asRecord(r);
      const link = str(rec?.url);
      if (!rec || !link) return [];
      return [
        {
          title: stripTags(str(rec.title) ?? link),
          url: link,
          snippet: stripTags(str(rec.description) ?? ""),
          publishedAt: str(rec.page_age),
        },
      ];
    });
  }
}

/** Brave's freshness: past day, week, month or year, the smallest that covers `days`. */
function braveFreshness(days: number): string {
  if (days <= 1) return "pd";
  if (days <= 7) return "pw";
  if (days <= 31) return "pm";
  return "py";
}

/** Google Programmable Search (Custom Search JSON API). At most 10 results per request. */
export class GoogleSearchAdapter implements WebSearchAdapter {
  readonly provider = "google" as const;
  constructor(private readonly opts: AdapterOpts & { apiKey: string; engineId: string }) {}

  async search(query: string, opts: SearchOptions): Promise<SearchResult[]> {
    const url = new URL("https://www.googleapis.com/customsearch/v1");
    url.searchParams.set("key", this.opts.apiKey);
    url.searchParams.set("cx", this.opts.engineId);
    url.searchParams.set("q", query);
    url.searchParams.set("num", String(Math.min(limitOf(opts), 10)));
    if (opts.region) url.searchParams.set("gl", opts.region.toLowerCase());
    if (opts.since) url.searchParams.set("dateRestrict", `d${Math.ceil(opts.since)}`);
    const res = await this.opts.http({
      method: "GET",
      url: url.toString(),
      timeoutMs: this.opts.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    });
    if (res.status >= 400) throw httpError("Google", res.status);
    const body = asRecord(res.body);
    if (!body) throw unreadable("Google");
    const items = body.items ?? [];
    if (!Array.isArray(items)) throw unreadable("Google");
    return items.flatMap((i): SearchResult[] => {
      const rec = asRecord(i);
      const link = str(rec?.link);
      if (!rec || !link) return [];
      const metatags = asRecord(rec.pagemap)?.metatags;
      const tags = Array.isArray(metatags) ? asRecord(metatags[0]) : null;
      return [
        {
          title: str(rec.title) ?? link,
          url: link,
          snippet: str(rec.snippet) ?? "",
          publishedAt: str(tags?.["article:published_time"]),
        },
      ];
    });
  }
}

/** Answers from fixtures keyed by normalised query, else the `default` set. No network. */
export class MockSearchAdapter implements WebSearchAdapter {
  readonly provider = "mock" as const;
  private readonly fixtures: Record<string, SearchResult[]>;
  constructor(opts: { fixtures?: Record<string, SearchResult[]> } = {}) {
    this.fixtures = opts.fixtures ?? SEARCH_FIXTURES;
  }

  async search(query: string, opts: SearchOptions): Promise<SearchResult[]> {
    const hit = this.fixtures[normaliseQuery(query)] ?? this.fixtures.default ?? [];
    return hit.slice(0, limitOf(opts));
  }
}

export type SearchEnv = {
  mode: IntegrationMode;
  braveKey?: string;
  googleKey?: string;
  googleEngineId?: string;
};

/** The providers to try, in order: Brave, then Google; the mock when neither is set up. */
export function searchAdaptersFor(env: SearchEnv, http: HttpClient): WebSearchAdapter[] {
  if (env.mode === "mock") return [new MockSearchAdapter()];
  const adapters: WebSearchAdapter[] = [];
  if (env.braveKey) adapters.push(new BraveSearchAdapter({ apiKey: env.braveKey, http }));
  if (env.googleKey && env.googleEngineId) {
    adapters.push(
      new GoogleSearchAdapter({ apiKey: env.googleKey, engineId: env.googleEngineId, http }),
    );
  }
  return adapters.length ? adapters : [new MockSearchAdapter()];
}

export type SearchScope = {
  /** Whose allowance and cache this is: the organisation id. */
  scope: string;
  /** Searches allowed for the scope per UTC day (from the organisation's plan). */
  dailyLimit: number;
};

export type WebSearch = (
  query: string,
  opts: SearchOptions,
  scope: SearchScope,
) => Promise<SearchOutcome>;

export type WebSearchDeps = {
  adapters: WebSearchAdapter[];
  log: IntegrationLogWriter;
  now?: () => Date;
  quota?: DailyQuota;
  /** Entries kept in the cache before the oldest are dropped. */
  cacheSize?: number;
};

/**
 * A search function with fallback, a per-scope daily cache and cap, and a log row per provider
 * call. Never throws: when every provider fails it returns no results. Cache and cap live in
 * process memory; the lead engine's run log records use per organisation (E13-04).
 */
export function createWebSearch(deps: WebSearchDeps): WebSearch {
  const now = deps.now ?? (() => new Date());
  const quota = deps.quota ?? createDailyQuota();
  const cache = new Map<string, { results: SearchResult[]; provider: SearchProvider }>();
  const cacheSize = deps.cacheSize ?? 500;

  const writeLog = async (ok: boolean, payload: Record<string, unknown>) => {
    try {
      await deps.log({
        adapter: WEB_LOG_ADAPTER.search,
        direction: LOG_DIRECTION.out,
        status: ok ? LOG_STATUS.ok : LOG_STATUS.failed,
        payload,
      });
    } catch {
      // Best effort, as for every adapter: a lost log row must not fail the search.
    }
  };

  return async (query, opts, { scope, dailyLimit }) => {
    const at = now();
    const key = searchCacheKey(scope, query, opts, at);
    const hit = cache.get(key);
    if (hit) return { results: hit.results, provider: hit.provider, cached: true, capped: false };
    if (!quota.take(scope, dailyLimit, at)) {
      return { results: [], provider: null, cached: false, capped: true };
    }

    for (const adapter of deps.adapters) {
      const started = Date.now();
      const base = { op: "search", provider: adapter.provider, query, options: opts, scope };
      try {
        const results = dedupeResults(await adapter.search(query, opts));
        await writeLog(true, {
          ...base,
          resultCount: results.length,
          durationMs: Date.now() - started,
        });
        if (cache.size >= cacheSize) cache.delete(cache.keys().next().value as string);
        cache.set(key, { results, provider: adapter.provider });
        return { results, provider: adapter.provider, cached: false, capped: false };
      } catch (err) {
        await writeLog(false, { ...base, error: toFailure(err), durationMs: Date.now() - started });
      }
    }
    return { results: [], provider: null, cached: false, capped: false };
  };
}

const appSearches = new Map<string, WebSearch>();

/**
 * An organisation's search: providers from the environment (Brave, then Google; the mock in
 * mock mode or with no keys), logged to that organisation's IntegrationLog. Each organisation
 * has its own cache and daily cap for the life of the server process, so one customer's
 * searches neither answer nor use up another's (ADR-005).
 */
export function webSearch(organisationId: string): WebSearch {
  let search = appSearches.get(organisationId);
  if (!search) {
    const env = getEnv();
    search = createWebSearch({
      adapters: searchAdaptersFor(
        {
          mode: env.INTEGRATION_MODE,
          braveKey: env.BRAVE_SEARCH_API_KEY,
          googleKey: env.GOOGLE_SEARCH_API_KEY,
          googleEngineId: env.GOOGLE_SEARCH_ENGINE_ID,
        },
        createFetchHttpClient(),
      ),
      log: prismaLogWriter(organisationId),
    });
    appSearches.set(organisationId, search);
  }
  return search;
}
