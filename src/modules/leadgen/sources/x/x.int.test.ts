import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createTestOrg, type TestOrg } from "@/test/tenant";

import { ensureLeadSources, runSource } from "../../runner";
import { sourceDefinition } from "../registry";
import type { AnySourceDefinition, SourceRunner } from "../types";
import type { XClient } from "./client";
import { mockXClient } from "./client";
import items from "./fixtures/items.json";
import { NOT_SET_UP, xRunner, type XClientFactory } from "./source";

// E13-25 acceptance criteria, a real run against a real database (no network: the mock client
// reads the fixtures, or a test client stands in):
// - a DM becomes an X lead with its conversation; a mention or keyword post becomes a Suggested
//   lead with the post link and text as evidence; only the public handle and name are kept;
// - a rate-limit answer ends the run cleanly and the next run carries on from the last seen id;
// - with no X account connected the run stops as "not set up".
const TAG = `xsrc${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const AT = new Date("2026-12-08T09:00:00.000Z");

let org: TestOrg;
const X = sourceDefinition("x")!;

/** The x source with its client replaced. */
function withClient(factory: XClientFactory): (key: string) => AnySourceDefinition | undefined {
  const def: AnySourceDefinition = {
    ...X,
    load: async () => ({ run: xRunner(factory) as unknown as SourceRunner }),
  };
  return (key) => (key === "x" ? def : sourceDefinition(key));
}

const xLeads = () =>
  org.db.lead.findMany({
    where: { sourceKey: "x" },
    include: { evidence: true, messages: true, identities: true },
    orderBy: { channelRef: "asc" },
  });
const cursor = async () =>
  (
    (await org.db.leadSource.findFirstOrThrow({ where: { key: "x" } })).config as {
      cursor?: Record<string, string>;
    }
  ).cursor ?? {};

beforeAll(async () => {
  org = await createTestOrg(TAG);
  await ensureLeadSources(org.db);
  await org.db.leadSource.updateMany({
    where: { key: "x" },
    data: { enabled: true, config: { keywords: ["internet provider"], cursor: {} } },
  });
}, 120_000);

afterAll(async () => {
  await org?.remove();
});

describe("the x source", () => {
  it("with no X account connected, a live run stops as not set up and reads nothing", async () => {
    const out = await runSource(org.id, "x", { now: AT, deps: { mode: () => "live" } });
    expect(out.status).toBe("FAILED");
    expect(out.error).toContain(NOT_SET_UP);
    expect(await xLeads()).toHaveLength(0);
  });

  it("in mock mode reads the fixtures: a DM lead and two suggestions with evidence", async () => {
    const out = await runSource(org.id, "x", { now: AT, deps: { mode: () => "mock" } });
    expect(out.status).toBe("OK");
    expect(out.fetched).toBe(3);
    const leads = await xLeads();
    expect(leads.map((l) => l.channelRef)).toEqual([
      "x:dm:1866000000000000101",
      "x:post:1866000000000000201",
      "x:post:1866000000000000301",
    ]);
    const [dm, mention, post] = leads;
    expect(dm).toMatchObject({ channel: "X", contactName: "Nkana Logistics" });
    expect(dm!.messages).toHaveLength(1);
    expect(dm!.identities.map((i) => i.value)).toEqual(["nkanalogistics"]);
    for (const signal of [mention!, post!]) {
      expect(signal.status).toBe("SUGGESTED");
      expect(signal.evidence[0]!.url).toMatch(/^https:\/\/x\.com\/.+\/status\/\d+$/);
      expect(signal.evidence[0]!.snippet.length).toBeGreaterThan(0);
    }
    // Only the public handle and display name: no X user id, bio or location anywhere.
    const stored = JSON.stringify(leads);
    // The user id as a value of its own (string or number), not as letters inside a random row id.
    expect(stored).not.toMatch(/(^|[^0-9a-z])9001([^0-9a-z]|$)/i);
    expect(stored).not.toContain("Not stored");
    expect(await cursor()).toEqual({
      dms: "1866000000000000101",
      mentions: "1866000000000000201",
      search: "1866000000000000301",
    });
  });

  it("a second run from the saved ids makes nothing new", async () => {
    const out = await runSource(org.id, "x", { now: AT, deps: { mode: () => "mock" } });
    expect(out.status).toBe("OK");
    expect(out.fetched).toBe(0);
    expect(await xLeads()).toHaveLength(3);
  });

  it("a rate limit ends the run cleanly; the next run carries on from the last seen id", async () => {
    const asked: { stream: string; sinceId?: string }[] = [];
    const newMention = {
      stream: "mentions",
      data: [{ id: "1866000000000000202", text: "@KafueTelecom quote please", author_id: "7" }],
      includes: { users: [{ id: "7", username: "mazabuka_mills", name: "Mazabuka Mills" }] },
    };
    let limited = true;
    const client: XClient = {
      async page(req) {
        asked.push({ stream: req.stream, sinceId: req.sinceId });
        if (req.stream === "mentions" && limited) return { ok: false, rateLimited: true };
        return mockXClient(
          [...(items as unknown[]), newMention].filter(
            (e) => (e as { stream: string }).stream !== "mentions" || e === newMention,
          ),
        ).page(req);
      },
    };
    const deps = { definition: withClient(async () => ({ client, accountId: "acct" })) };

    const first = await runSource(org.id, "x", { now: AT, deps });
    expect(first.status).toBe("OK");
    expect(first.error).toBeNull();
    expect(asked.map((a) => a.stream)).toEqual(["dms", "mentions"]);
    expect((await cursor()).mentions).toBe("1866000000000000201");

    limited = false;
    asked.length = 0;
    const second = await runSource(org.id, "x", { now: AT, deps });
    expect(second.status).toBe("OK");
    expect(asked.find((a) => a.stream === "mentions")?.sinceId).toBe("1866000000000000201");
    expect(await xLeads()).toHaveLength(4);
    expect((await cursor()).mentions).toBe("1866000000000000202");
  });
});
