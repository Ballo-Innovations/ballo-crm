// leadgen source `x` (E13-25): the X API v2 adapter, mock and live. The mock reads the recorded
// pages in fixtures/items.json and returns only posts newer than the last seen id. The live
// client uses the token of the organisation's connected X account (ChannelConnection, E13-05)
// on the official API; the API tier is still waiting on approval (spec section 11), so it has
// not been exercised against the real service.

import { xPageSchema, type XFetchResult, type XStream } from "./service";

export type XRequest = {
  stream: XStream;
  /** Only posts newer than this id. */
  sinceId?: string;
  /** For `search`: the query built from the keywords. */
  query?: string;
  /** The company account's X user id (mentions). */
  accountId: string;
};

export interface XClient {
  page(req: XRequest): Promise<XFetchResult>;
}

/** Reads the recorded pages; each entry of `items` is `{stream, data, includes}`. */
export function mockXClient(items: unknown): XClient {
  const recorded = Array.isArray(items) ? items : [];
  return {
    async page(req) {
      const entry = recorded.find(
        (e): e is Record<string, unknown> =>
          !!e && typeof e === "object" && (e as { stream?: unknown }).stream === req.stream,
      );
      if (!entry) return { ok: true, page: xPageSchema.parse({}) };
      if (entry.rateLimited === true) return { ok: false, rateLimited: true };
      const page = xPageSchema.parse(entry);
      const since = req.sinceId ? BigInt(req.sinceId) : null;
      return {
        ok: true,
        page: { ...page, data: page.data.filter((p) => since === null || BigInt(p.id) > since) },
      };
    },
  };
}

const API = "https://api.x.com/2";
const USER_FIELDS = "user.fields=username,name";

function urlFor(req: XRequest): string {
  const since = req.sinceId ? `&since_id=${encodeURIComponent(req.sinceId)}` : "";
  switch (req.stream) {
    case "dms":
      return `${API}/dm_events?event_types=MessageCreate&dm_event.fields=id,text,sender_id,created_at,event_type&expansions=sender_id&${USER_FIELDS}`;
    case "mentions":
      return `${API}/users/${encodeURIComponent(req.accountId)}/mentions?tweet.fields=created_at,author_id&expansions=author_id&${USER_FIELDS}${since}`;
    case "search":
      return `${API}/tweets/search/recent?query=${encodeURIComponent(req.query ?? "")}&tweet.fields=created_at,author_id&expansions=author_id&${USER_FIELDS}${since}`;
  }
}

/** The official API with the account's bearer token. A 429 is a clean stop, not a failure. */
export function liveXClient(
  accessToken: string,
  fetchImpl: typeof fetch = globalThis.fetch,
): XClient {
  return {
    async page(req) {
      const res = await fetchImpl(urlFor(req), {
        headers: { authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(15_000),
      });
      if (res.status === 429) return { ok: false, rateLimited: true };
      if (!res.ok) throw new Error(`X answered ${res.status} for ${req.stream}.`);
      const page = xPageSchema.parse(await res.json());
      if (req.stream !== "dms" || !req.sinceId) return { ok: true, page };
      // dm_events has no since_id: drop what was seen before.
      const since = BigInt(req.sinceId);
      return { ok: true, page: { ...page, data: page.data.filter((p) => BigInt(p.id) > since) } };
    },
  };
}
