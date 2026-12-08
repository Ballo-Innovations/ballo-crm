// leadgen module - the lead source contract (E13-04, lead engine spec section 3). Each source
// lives in its own folder, sources/<key>/, and exports one LeadSourceDefinition from its
// index.ts. A source ticket edits only its own folder: the registry already lists every key.
// Pure and client-safe: types and zod only, so the review-first rule and the admin page can read
// the registry without pulling in a source's server code (a built source loads it with `load`).

import type { ChannelProvider, LeadChannel } from "@prisma/client";
import type { z } from "zod";

import type { LeadAllowance, LeadSourcePlan } from "@/lib/plans";
import type { TenantClient } from "@/lib/tenant-db";
import type { FetchResult, SearchOptions, SearchResult } from "@/modules/integrations/web/types";
import type { IntakeItem } from "@/modules/pipeline/intake/types";

/** How items arrive: pushed to a webhook, fetched on a timer, or read from our own data. */
export type SourceMode = "webhook" | "poll" | "internal";

/** What one run used, recorded on its LeadSourceRun (spec section 8). Sources add to it. */
export type UsageCounter = { searches: number; fetches: number; aiCalls: number };

/** Everything a source may use during one run, for one organisation. */
export type SourceContext<C = unknown> = {
  organisationId: string;
  /** The organisation's tenant client (ADR-005): the only database a source may touch. */
  db: TenantClient;
  /** The organisation's settings for the source, already checked by its `configSchema`. */
  config: C;
  now: Date;
  /** When the source last ran for this organisation; null on its first run. */
  lastRunAt: Date | null;
  /** "mock" (INTEGRATION_MODE=mock): read `fixtures` and make no network call. */
  mode: "mock" | "live";
  /** The source's fixtures, keyed by file name without `.json`. */
  fixtures: Readonly<Record<string, unknown>>;
  /** The organisation's daily allowance from its plan. */
  allowance: LeadAllowance;
  /** Use so far in this run. `search` and `fetch` count themselves; add `aiCalls` yourself. */
  usage: UsageCounter;
  /** A web search for this organisation (cached, capped by the plan); counted in `usage`. */
  search(query: string, opts?: SearchOptions): Promise<SearchResult[]>;
  /** A public page fetch for this organisation; counted in `usage`. Never throws. */
  fetch(url: string): Promise<FetchResult>;
};

/** A poll or internal source's work: the items found this run. ingestLead decides the rest. */
export type SourceRunner<C = unknown> = (ctx: SourceContext<C>) => Promise<readonly IntakeItem[]>;

/**
 * A webhook source's work: one delivery's payload to intake items (E13-05 calls it). Most read
 * the payload alone; one whose callback only names the item (Meta lead ads send a leadgen id)
 * fetches it, so it may be async and gets the organisation's tenant client, mode and fixtures.
 */
export type SourceParser<C = unknown> = (
  payload: unknown,
  ctx: Pick<SourceContext<C>, "organisationId" | "config" | "now" | "db" | "mode" | "fixtures">,
) => readonly IntakeItem[] | Promise<readonly IntakeItem[]>;

/**
 * A parse that reads the payload alone and returns at once (the message channels, E13-10 and
 * E13-11). It is a `SourceParser`, and its callers and tests need not build the full context.
 */
export type SyncSourceParser<C = unknown> = (
  payload: unknown,
  ctx?: Partial<Pick<SourceContext<C>, "organisationId" | "config" | "now">>,
) => readonly IntakeItem[];

/**
 * How a webhook source's calls are proved genuine (E13-05). The receiver checks the raw body
 * before anything is read or written:
 * - `hmac-sha256`: `<prefix><HMAC-SHA256 of the raw body>` in `header` (hex unless base64);
 * - `meta`: Meta's `X-Hub-Signature-256: sha256=<hex>` with the app secret, and the
 *   `hub.verify_token` challenge on GET;
 * - `tiktok`: `t=<unix seconds>,s=<hex HMAC-SHA256 of "<t>.<body>">` in `header`, at most five
 *   minutes old;
 * - `body-key`: a shared key inside the JSON body (Google Ads lead forms send `google_key`).
 */
export type WebhookVerifier =
  | { kind: "hmac-sha256"; header: string; prefix: string; encoding: "hex" | "base64" }
  | { kind: "meta" }
  | { kind: "tiktok"; header: string }
  | { kind: "body-key"; field: string };

/**
 * Which organisation a call is for (ADR-005, spec section 7): `?org=<slug>` with the
 * organisation's own secret for the source, or, for a platform-wide app, the account id in the
 * payload looked up in ChannelConnection, verified with the platform app's secret.
 */
export type WebhookTenancy =
  { kind: "org-slug" } | { kind: "platform"; app: "META" | "TIKTOK"; provider: ChannelProvider };

/** A webhook source's receiver settings: GET/POST /api/v1/webhooks/leads/<key>. */
export type WebhookSpec = { verifier: WebhookVerifier; tenancy: WebhookTenancy };

/** What a webhook source's `resolve` may use: the organisation's connected accounts, read only. */
export type ResolveContext<C = unknown> = Pick<
  SourceContext<C>,
  "organisationId" | "config" | "now" | "mode"
> & {
  /**
   * A GET on the provider's API (the Meta Graph API) with the organisation's connected account
   * token for `provider`. Null when it has none, in mock mode, or when the call is refused or
   * fails (a profile the person does not share). Never throws.
   */
  graph(
    provider: ChannelProvider,
    path: string,
    query?: Record<string, string>,
  ): Promise<Record<string, unknown> | null>;
};

/**
 * A webhook source's lookups after its parse and before intake, for what the payload does not
 * carry (a Messenger sender's name). The receiver keeps the parsed items if it throws.
 */
export type SourceResolver<C = unknown> = (
  items: readonly IntakeItem[],
  ctx: ResolveContext<C>,
) => Promise<readonly IntakeItem[]>;

/** What a built source's `load` resolves to (usually `import("./source")`). */
export type SourceModule<C = unknown> = {
  run?: SourceRunner<C>;
  parse?: SourceParser<C>;
  resolve?: SourceResolver<C>;
};

export type LeadSourceDefinition<C = unknown> = {
  /** The folder name and LeadSource.key. */
  key: string;
  /** The name shown on the Lead sources page. */
  label: string;
  /** The channel its leads carry; null for an internal source (it sets the channel per item). */
  channel: LeadChannel | null;
  mode: SourceMode;
  /** The ticket that builds it. */
  ticket: string;
  /** Its leads are always Suggested, whatever their confidence (spec section 3). */
  reviewFirst: boolean;
  /** Which plans include it (spec section 8). */
  plan: LeadSourcePlan;
  /** Minutes between scheduled runs of a poll or internal source; null for a webhook source. */
  defaultIntervalMinutes: number | null;
  /**
   * A webhook source with work left over from its calls (a fetch to retry): its `run` is
   * scheduled this often to finish it. Left out for the rest, which have nothing to run.
   */
  followUpMinutes?: number;
  /** False until its ticket ships: it never runs and the admin page shows "not built". */
  built: boolean;
  /** Checks the organisation's settings for the source (LeadSource.config). */
  configSchema: z.ZodType<C>;
  /** The default settings a new organisation's row starts with. */
  defaultConfig: C;
  /** Its fixtures (sources/<key>/fixtures/*.json), read in mock mode. */
  fixtures: Readonly<Record<string, unknown>>;
  /**
   * A webhook source's verifier and tenancy (E13-05). Left out: `hmac-sha256` in
   * `x-signature` (`sha256=<hex>`) with the organisation's own secret, named by `?org=<slug>`.
   */
  webhook?: WebhookSpec;
  /**
   * How an admin sets up a webhook source, shown on its Lead sources entry beside the callback
   * address. Left out: the general steps (connect the account, give the provider the address).
   */
  setupSteps?: readonly string[];
  /** Loads the source's server code; absent while it is not built or for a built-in channel. */
  load?: () => Promise<SourceModule<C>>;
};

/** A definition with its config type erased, as the registry holds it. */
export type AnySourceDefinition = LeadSourceDefinition<unknown>;
