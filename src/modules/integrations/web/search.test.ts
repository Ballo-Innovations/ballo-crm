import { describe, expect, it } from "vitest";

import { IntegrationError } from "../service";
import type { HttpClient, HttpRequest, HttpResponse, IntegrationLogEntry } from "../types";
import {
  BraveSearchAdapter,
  createWebSearch,
  GoogleSearchAdapter,
  MockSearchAdapter,
  searchAdaptersFor,
} from "./search";
import type { SearchResult, WebSearchAdapter } from "./types";

// E13-07: Brave first, Google Programmable Search as the fallback, the fixture mock when neither
// key is set; results cached per scope per day; capped per scope per day; every call logged;
// nothing ever throws.

function http(respond: (req: HttpRequest) => HttpResponse | Promise<HttpResponse>) {
  const requests: HttpRequest[] = [];
  const client: HttpClient = async (req) => {
    requests.push(req);
    return respond(req);
  };
  return { client, requests };
}

function logs() {
  const rows: IntegrationLogEntry[] = [];
  return {
    rows,
    write: async (e: IntegrationLogEntry) => {
      rows.push(e);
      return { id: `log${rows.length}` };
    },
  };
}

const result = (n: number): SearchResult => ({
  title: `Result ${n}`,
  url: `https://example.zm/${n}`,
  snippet: `Snippet ${n}`,
  publishedAt: null,
});

function fixed(provider: WebSearchAdapter["provider"], answer: () => Promise<SearchResult[]>) {
  let calls = 0;
  const adapter: WebSearchAdapter = {
    provider,
    search: async () => {
      calls += 1;
      return answer();
    },
  };
  return { adapter, calls: () => calls };
}

describe("BraveSearchAdapter", () => {
  it("sends the key in the subscription header and maps web results", async () => {
    const { client, requests } = http(() => ({
      status: 200,
      body: {
        web: {
          results: [
            {
              title: "Fibre tender",
              url: "https://zppa.org.zm/t/1",
              description: "Supply of <strong>fibre</strong>",
              page_age: "2026-11-30T08:00:00",
            },
            { title: "No date", url: "https://a.zm/", description: "x" },
          ],
        },
      },
    }));
    const brave = new BraveSearchAdapter({ apiKey: "brave-key", http: client });
    const out = await brave.search("fibre tender", { region: "ZM", since: 7, limit: 5 });

    const url = new URL(requests[0]!.url);
    expect(url.origin + url.pathname).toBe("https://api.search.brave.com/res/v1/web/search");
    expect(url.searchParams.get("q")).toBe("fibre tender");
    expect(url.searchParams.get("count")).toBe("5");
    expect(url.searchParams.get("country")).toBe("zm");
    expect(url.searchParams.get("freshness")).toBe("pw");
    expect(requests[0]!.headers?.["X-Subscription-Token"]).toBe("brave-key");
    expect(out).toEqual([
      {
        title: "Fibre tender",
        url: "https://zppa.org.zm/t/1",
        snippet: "Supply of fibre",
        publishedAt: "2026-11-30T08:00:00",
      },
      { title: "No date", url: "https://a.zm/", snippet: "x", publishedAt: null },
    ]);
  });

  it("throws an IntegrationError on an HTTP error, so the fallback can take over", async () => {
    const { client } = http(() => ({ status: 429, body: { error: "rate limited" } }));
    await expect(
      new BraveSearchAdapter({ apiKey: "k", http: client }).search("x", {}),
    ).rejects.toBeInstanceOf(IntegrationError);
  });

  it("throws on a reply it cannot read", async () => {
    const { client } = http(() => ({ status: 200, body: { web: { results: "nope" } } }));
    await expect(
      new BraveSearchAdapter({ apiKey: "k", http: client }).search("x", {}),
    ).rejects.toBeInstanceOf(IntegrationError);
  });
});

describe("GoogleSearchAdapter", () => {
  it("sends key, engine id, country and date restriction, and maps items", async () => {
    const { client, requests } = http(() => ({
      status: 200,
      body: {
        items: [
          {
            title: "Data centre opens",
            link: "https://news.zm/dc",
            snippet: "A new data centre in Lusaka",
            pagemap: { metatags: [{ "article:published_time": "2026-11-20" }] },
          },
        ],
      },
    }));
    const google = new GoogleSearchAdapter({ apiKey: "g-key", engineId: "cx1", http: client });
    const out = await google.search("data centre lusaka", { region: "ZM", since: 30, limit: 20 });

    const url = new URL(requests[0]!.url);
    expect(url.origin + url.pathname).toBe("https://www.googleapis.com/customsearch/v1");
    expect(url.searchParams.get("key")).toBe("g-key");
    expect(url.searchParams.get("cx")).toBe("cx1");
    expect(url.searchParams.get("gl")).toBe("zm");
    expect(url.searchParams.get("dateRestrict")).toBe("d30");
    // Google returns at most 10 per request.
    expect(url.searchParams.get("num")).toBe("10");
    expect(out).toEqual([
      {
        title: "Data centre opens",
        url: "https://news.zm/dc",
        snippet: "A new data centre in Lusaka",
        publishedAt: "2026-11-20",
      },
    ]);
  });

  it("returns no results when Google finds nothing (no items field)", async () => {
    const { client } = http(() => ({ status: 200, body: { searchInformation: {} } }));
    const google = new GoogleSearchAdapter({ apiKey: "k", engineId: "c", http: client });
    expect(await google.search("nothing", {})).toEqual([]);
  });
});

describe("MockSearchAdapter", () => {
  it("answers from fixtures by query, and from the default fixture otherwise", async () => {
    const mock = new MockSearchAdapter({
      fixtures: { "fibre tender": [result(1)], default: [result(9)] },
    });
    expect(await mock.search("  Fibre   TENDER ", {})).toEqual([result(1)]);
    expect(await mock.search("something else", {})).toEqual([result(9)]);
  });

  it("ships a default fixture set on disk, so the engine runs with the network off", async () => {
    const out = await new MockSearchAdapter().search("anything at all", { limit: 3 });
    expect(out.length).toBeGreaterThan(0);
    expect(out.length).toBeLessThanOrEqual(3);
  });
});

describe("searchAdaptersFor (which providers, in which order)", () => {
  const { client } = http(() => ({ status: 200, body: {} }));
  const providers = (env: Parameters<typeof searchAdaptersFor>[0]) =>
    searchAdaptersFor(env, client).map((a) => a.provider);

  it("uses Brave, then Google, when both are configured", () => {
    expect(providers({ braveKey: "b", googleKey: "g", googleEngineId: "c", mode: "live" })).toEqual(
      ["brave", "google"],
    );
  });

  it("uses whichever one is configured", () => {
    expect(providers({ braveKey: "b", mode: "live" })).toEqual(["brave"]);
    expect(providers({ googleKey: "g", googleEngineId: "c", mode: "live" })).toEqual(["google"]);
  });

  it("needs both the Google key and the engine id", () => {
    expect(providers({ googleKey: "g", mode: "live" })).toEqual(["mock"]);
  });

  it("uses the mock when no key is set, and always in mock mode", () => {
    expect(providers({ mode: "live" })).toEqual(["mock"]);
    expect(providers({ braveKey: "b", googleKey: "g", googleEngineId: "c", mode: "mock" })).toEqual(
      ["mock"],
    );
  });
});

describe("createWebSearch", () => {
  const now = () => new Date("2026-12-02T10:00:00Z");

  it("answers from the first provider and logs one SEARCH row", async () => {
    const brave = fixed("brave", async () => [result(1), result(1), result(2)]);
    const log = logs();
    const search = createWebSearch({ adapters: [brave.adapter], log: log.write, now });

    const out = await search("fibre", { region: "ZM" }, { scope: "org1", dailyLimit: 10 });

    expect(out).toEqual({
      results: [result(1), result(2)],
      provider: "brave",
      cached: false,
      capped: false,
    });
    expect(log.rows).toHaveLength(1);
    expect(log.rows[0]).toMatchObject({ adapter: "SEARCH", direction: "OUT", status: "OK" });
    expect(log.rows[0]!.payload).toMatchObject({
      provider: "brave",
      query: "fibre",
      scope: "org1",
      resultCount: 2,
    });
  });

  it("falls back to Google when Brave fails, logging both calls", async () => {
    const brave = fixed("brave", async () => {
      throw new IntegrationError("HTTP", "Brave answered 500.", 500);
    });
    const google = fixed("google", async () => [result(3)]);
    const log = logs();
    const search = createWebSearch({
      adapters: [brave.adapter, google.adapter],
      log: log.write,
      now,
    });

    const out = await search("fibre", {}, { scope: "org1", dailyLimit: 10 });

    expect(out.provider).toBe("google");
    expect(out.results).toEqual([result(3)]);
    expect(log.rows.map((r) => [r.payload.provider, r.status])).toEqual([
      ["brave", "FAILED"],
      ["google", "OK"],
    ]);
  });

  it("returns no results and never throws when every provider fails", async () => {
    const down = fixed("brave", async () => {
      throw new Error("socket hang up");
    });
    const search = createWebSearch({ adapters: [down.adapter], log: logs().write, now });
    await expect(search("x", {}, { scope: "org1", dailyLimit: 10 })).resolves.toEqual({
      results: [],
      provider: null,
      cached: false,
      capped: false,
    });
  });

  it("still answers when the log write fails", async () => {
    const brave = fixed("brave", async () => [result(1)]);
    const search = createWebSearch({
      adapters: [brave.adapter],
      log: async () => {
        throw new Error("db down");
      },
      now,
    });
    expect((await search("x", {}, { scope: "org1", dailyLimit: 10 })).results).toEqual([result(1)]);
  });

  it("caches per scope per day, so a repeat makes no call and costs no allowance", async () => {
    const brave = fixed("brave", async () => [result(1)]);
    const search = createWebSearch({ adapters: [brave.adapter], log: logs().write, now });

    await search("fibre", {}, { scope: "org1", dailyLimit: 1 });
    const again = await search(" FIBRE ", {}, { scope: "org1", dailyLimit: 1 });

    expect(again).toMatchObject({ cached: true, capped: false, results: [result(1)] });
    expect(brave.calls()).toBe(1);
  });

  it("does not share one scope's cached results with another", async () => {
    const brave = fixed("brave", async () => [result(1)]);
    const search = createWebSearch({ adapters: [brave.adapter], log: logs().write, now });
    await search("fibre", {}, { scope: "org1", dailyLimit: 5 });
    const other = await search("fibre", {}, { scope: "org2", dailyLimit: 5 });
    expect(other.cached).toBe(false);
    expect(brave.calls()).toBe(2);
  });

  it("stops at the scope's daily limit without calling the provider", async () => {
    const brave = fixed("brave", async () => [result(1)]);
    const search = createWebSearch({ adapters: [brave.adapter], log: logs().write, now });

    await search("a", {}, { scope: "org1", dailyLimit: 1 });
    const capped = await search("b", {}, { scope: "org1", dailyLimit: 1 });

    expect(capped).toEqual({ results: [], provider: null, cached: false, capped: true });
    expect(brave.calls()).toBe(1);
  });
});
