import { describe, expect, it } from "vitest";

import { mockXClient } from "./client";
import items from "./fixtures/items.json";
import {
  newerId,
  pageItems,
  pageNewestId,
  searchQuery,
  xConfigSchema,
  xPageSchema,
} from "./service";

// E13-25: the parse of X API v2 pages, and the mock adapter that reads the fixtures.
const NOW = new Date("2026-12-08T09:00:00Z");
const pageOf = (stream: string) =>
  xPageSchema.parse((items as { stream: string }[]).find((e) => e.stream === stream));

describe("pageItems", () => {
  it("makes a DM an X lead with its conversation and the sender's handle", () => {
    const [dm] = pageItems("dms", pageOf("dms"), NOW);
    expect(dm).toMatchObject({
      channel: "X",
      channelRef: "x:dm:1866000000000000101",
      contactName: "Nkana Logistics",
      identities: [{ kind: "X", value: "NkanaLogistics" }],
      messages: [{ direction: "IN", externalId: "x:dm:1866000000000000101" }],
    });
    expect(dm!.evidence).toBeUndefined();
    expect(dm!.confidence).toBeUndefined();
  });

  it("makes a mention a low-confidence signal with the post link and text as evidence", () => {
    const [m] = pageItems("mentions", pageOf("mentions"), NOW);
    expect(m!.confidence).toBeLessThan(70);
    expect(m!.evidence).toEqual([
      expect.objectContaining({
        url: "https://x.com/chisamba_agro/status/1866000000000000201",
        snippet: expect.stringContaining("dedicated link for our Ndola branch"),
        kind: "POST",
      }),
    ]);
  });

  it("makes a keyword post a signal too", () => {
    const [p] = pageItems("search", pageOf("search"), NOW);
    expect(p).toMatchObject({ channel: "X", channelRef: "x:post:1866000000000000301" });
    expect(p!.evidence?.[0]?.url).toBe("https://x.com/lwiindi_health/status/1866000000000000301");
  });

  it("stores only the public handle and display name of the person", () => {
    const all = (["dms", "mentions", "search"] as const).flatMap((s) =>
      pageItems(s, pageOf(s), NOW),
    );
    for (const item of all) {
      const text = JSON.stringify(item);
      expect(text).not.toMatch(/"900[123]"/);
      expect(text).not.toContain('Kitwe"');
      expect(text).not.toContain("Not stored");
      expect(Object.keys(item.raw as object).sort()).toEqual(
        expect.arrayContaining(["handle", "name"]),
      );
      expect(item.raw).not.toHaveProperty("author_id");
    }
  });

  it("skips a post whose author is not in the page", () => {
    const page = xPageSchema.parse({ data: [{ id: "1", text: "hi", author_id: "x" }] });
    expect(pageItems("mentions", page, NOW)).toEqual([]);
  });
});

describe("cursors and queries", () => {
  it("compares 64-bit post ids as numbers, not text", () => {
    expect(newerId("999", "1000")).toBe("1000");
    expect(newerId(undefined, "5")).toBe("5");
    expect(newerId("1866000000000000201", "1866000000000000101")).toBe("1866000000000000201");
    expect(pageNewestId(pageOf("mentions"))).toBe("1866000000000000201");
    expect(pageNewestId(xPageSchema.parse({}))).toBeUndefined();
  });

  it("builds one search for any keyword, phrases quoted, no retweets", () => {
    expect(searchQuery(["fibre", "internet provider"])).toBe(
      '(fibre OR "internet provider") -is:retweet',
    );
    expect(searchQuery([])).toBeNull();
    expect(searchQuery(["  "])).toBeNull();
  });

  it("starts with no keywords and no cursor", () => {
    expect(xConfigSchema.parse({})).toEqual({ keywords: [], cursor: {} });
  });
});

describe("mockXClient", () => {
  it("returns only posts newer than the last seen id", async () => {
    const client = mockXClient(items);
    const first = await client.page({ stream: "mentions", accountId: "mock" });
    expect(first.ok && first.page.data).toHaveLength(1);
    const again = await client.page({
      stream: "mentions",
      accountId: "mock",
      sinceId: "1866000000000000201",
    });
    expect(again.ok && again.page.data).toHaveLength(0);
  });

  it("answers a recorded rate limit as a clean stop", async () => {
    const client = mockXClient([{ stream: "dms", rateLimited: true }]);
    expect(await client.page({ stream: "dms", accountId: "mock" })).toEqual({
      ok: false,
      rateLimited: true,
    });
  });
});
