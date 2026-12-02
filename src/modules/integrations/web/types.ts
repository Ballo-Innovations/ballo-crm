// integrations module - web fetch and search types (E13-07). The lead engine's sources and
// enrichers read public pages and search results only through these.

/** Why a URL was not fetched. None of these is an error to the caller. */
export type FetchRefusal =
  | "INVALID_URL"
  | "SCHEME"
  | "CREDENTIALS"
  | "BLOCKED_HOST"
  | "PRIVATE_ADDRESS"
  | "ROBOTS"
  | "TOO_MANY_REDIRECTS"
  | "TOO_LARGE"
  | "UNSUPPORTED_TYPE"
  | "TIMEOUT"
  | "HTTP_ERROR"
  | "NETWORK"
  | "UNREADABLE";

export type FetchedPage = {
  /** The URL asked for. */
  url: string;
  /** Where the content came from after redirects. */
  finalUrl: string;
  kind: "html" | "text" | "pdf";
  title: string | null;
  /** Readable text: HTML cleaned, PDF text by page separated by blank lines. */
  text: string;
  /** sha256 of `text`, so a re-fetch can tell whether the page changed. */
  contentHash: string;
  httpStatus: number;
  fetchedAt: Date;
};

export type FetchResult = { ok: true; page: FetchedPage } | { ok: false; reason: FetchRefusal };

export type SearchOptions = {
  /** Country code, for example "ZM". */
  region?: string;
  /** Only results published in the last N days. */
  since?: number;
  /** At most this many results (default 10, max 20). */
  limit?: number;
};

export type SearchResult = {
  title: string;
  url: string;
  snippet: string;
  /** ISO date when the provider gives one. */
  publishedAt: string | null;
};

export interface WebSearchAdapter {
  readonly provider: SearchProvider;
  search(query: string, opts: SearchOptions): Promise<SearchResult[]>;
}

export type SearchProvider = "brave" | "google" | "mock";

export type SearchOutcome = {
  results: SearchResult[];
  /** Which provider answered, or null when none did (all failed, or the daily cap was hit). */
  provider: SearchProvider | null;
  cached: boolean;
  /** Set when no search was made because the scope's daily allowance is used up. */
  capped: boolean;
};
