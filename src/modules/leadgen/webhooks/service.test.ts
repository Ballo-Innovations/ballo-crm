import { createHmac } from "node:crypto";

import { describe, expect, it } from "vitest";
import { z } from "zod";

import { defineSource } from "../sources/define";
import { sourceDefinition, SOURCES } from "../sources/registry";
import type { AnySourceDefinition, WebhookVerifier } from "../sources/types";
import {
  DEFAULT_WEBHOOK,
  GOOGLE_ADS_WEBHOOK,
  META_WEBHOOK,
  TIKTOK_WEBHOOK,
} from "../sources/webhook-presets";
import {
  challengeAnswer,
  channelTokenContext,
  leadSecretContext,
  META_ROUTES,
  META_SOURCES,
  newLeadSourceSecret,
  parseTiktokSignature,
  routeMetaCallback,
  routePlatformCallback,
  routeTiktokCallback,
  samplePayload,
  servedByReceiver,
  signCall,
  verifyCall,
  webhookSpecFor,
} from "./service";
import { LEAD_SECRET_PREFIX, TIKTOK_SIGNATURE_MAX_AGE_SECONDS } from "./types";

// E13-05, from the ticket and the lead engine spec sections 3 and 7: every verifier a source can
// declare (HMAC header schemes including Meta's X-Hub-Signature-256, TikTok's timestamped
// signature, Google's form key) and the GET verify-token challenge; one Meta callback routed by
// object and field to the source that owns it; a payload split by account.

const NOW = 1_800_000_000;
const headers = (h: Record<string, string>) => ({
  get: (name: string) => h[name.toLowerCase()] ?? null,
});
const hex = (secret: string, data: string) =>
  createHmac("sha256", secret).update(data, "utf8").digest("hex");

function def(over: Partial<AnySourceDefinition>): AnySourceDefinition {
  return defineSource({
    key: "hook",
    label: "Hook",
    channel: "WEB_FORM",
    mode: "webhook",
    ticket: "T",
    reviewFirst: false,
    plan: "ALL",
    defaultIntervalMinutes: null,
    built: true,
    configSchema: z.looseObject({}),
    defaultConfig: {},
    fixtures: {},
    ...over,
  });
}

describe("which sources the receiver serves", () => {
  it("serves webhook sources not built yet, and built ones with a load; not E9-09 channels or polls", () => {
    expect(servedByReceiver(sourceDefinition("whatsapp"))).toBe(true);
    expect(servedByReceiver(sourceDefinition("email"))).toBe(false);
    expect(servedByReceiver(sourceDefinition("tenders"))).toBe(false);
    expect(servedByReceiver(undefined)).toBe(false);
    expect(servedByReceiver(def({ load: async () => ({}) }))).toBe(true);
  });

  it("uses the source's declared spec, else the default HMAC with ?org", () => {
    expect(webhookSpecFor(def({}))).toBe(DEFAULT_WEBHOOK);
    expect(webhookSpecFor(sourceDefinition("whatsapp")!)).toEqual(META_WEBHOOK.whatsapp);
    expect(webhookSpecFor(sourceDefinition("tiktok-leads")!)).toEqual(TIKTOK_WEBHOOK);
    expect(webhookSpecFor(sourceDefinition("google-ads-leads")!)).toEqual(GOOGLE_ADS_WEBHOOK);
  });

  it("every Meta source declares the Meta verifier and is in the routing table", () => {
    for (const key of META_SOURCES) {
      const d = sourceDefinition(key);
      expect(d?.webhook?.verifier.kind, key).toBe("meta");
    }
    const metaDeclared = SOURCES.filter((s) => s.webhook?.verifier.kind === "meta").map(
      (s) => s.key,
    );
    expect(new Set(metaDeclared)).toEqual(new Set(META_SOURCES));
  });
});

describe("secrets and seal contexts", () => {
  it("makes long, prefixed, different secrets", () => {
    const a = newLeadSourceSecret();
    expect(a.startsWith(LEAD_SECRET_PREFIX)).toBe(true);
    expect(a.length).toBeGreaterThan(40);
    expect(newLeadSourceSecret()).not.toBe(a);
  });

  it("binds a secret to its organisation and source, a token to its account", () => {
    expect(leadSecretContext("o1", "web")).not.toBe(leadSecretContext("o2", "web"));
    expect(channelTokenContext("o1", "FACEBOOK", "p1")).not.toBe(
      channelTokenContext("o1", "FACEBOOK", "p2"),
    );
  });
});

describe("verifyCall and signCall", () => {
  const body = JSON.stringify({ hello: "world" });
  const cases: [string, WebhookVerifier][] = [
    ["hmac hex", DEFAULT_WEBHOOK.verifier],
    ["hmac base64", { kind: "hmac-sha256", header: "x-sig", prefix: "", encoding: "base64" }],
    ["meta", { kind: "meta" }],
    ["tiktok", TIKTOK_WEBHOOK.verifier],
    ["google key", GOOGLE_ADS_WEBHOOK.verifier],
  ];

  for (const [name, verifier] of cases) {
    it(`${name}: a signed call verifies; another secret, no secret or a changed body does not`, () => {
      const signed = signCall(verifier, "s3cret", { hello: "world" }, NOW);
      const call = { rawBody: signed.rawBody, headers: headers(signed.headers), nowSeconds: NOW };
      expect(verifyCall(verifier, ["s3cret"], call)).toBe(true);
      expect(verifyCall(verifier, ["other", "s3cret"], call)).toBe(true);
      expect(verifyCall(verifier, ["other"], call)).toBe(false);
      expect(verifyCall(verifier, [], call)).toBe(false);
      expect(verifyCall(verifier, [""], call)).toBe(false);
      // A form key is a shared password in the body, not a signature over it: only the signing
      // schemes notice a changed body.
      if (verifier.kind !== "body-key") {
        const tampered = signed.rawBody.replace("world", "w0rld");
        expect(verifyCall(verifier, ["s3cret"], { ...call, rawBody: tampered })).toBe(false);
      }
    });
  }

  it("a missing or malformed header is refused", () => {
    const none = { rawBody: body, headers: headers({}), nowSeconds: NOW };
    expect(verifyCall(DEFAULT_WEBHOOK.verifier, ["s"], none)).toBe(false);
    expect(verifyCall({ kind: "meta" }, ["s"], none)).toBe(false);
    expect(verifyCall(TIKTOK_WEBHOOK.verifier, ["s"], none)).toBe(false);
    expect(verifyCall(GOOGLE_ADS_WEBHOOK.verifier, ["s"], none)).toBe(false);
    const noPrefix = headers({ "x-signature": hex("s", body) });
    expect(verifyCall(DEFAULT_WEBHOOK.verifier, ["s"], { ...none, headers: noPrefix })).toBe(false);
    const metaNoPrefix = headers({ "x-hub-signature-256": hex("s", body) });
    expect(verifyCall({ kind: "meta" }, ["s"], { ...none, headers: metaNoPrefix })).toBe(false);
    expect(verifyCall(GOOGLE_ADS_WEBHOOK.verifier, ["s"], { ...none, rawBody: "not json" })).toBe(
      false,
    );
    expect(verifyCall(GOOGLE_ADS_WEBHOOK.verifier, ["s"], { ...none, rawBody: "[1]" })).toBe(false);
  });

  it("Meta's header is X-Hub-Signature-256 with sha256=<hex of the raw body>, any case", () => {
    const sig = `sha256=${hex("app", body)}`.toUpperCase().replace("SHA256=", "sha256=");
    const call = {
      rawBody: body,
      headers: headers({ "x-hub-signature-256": sig }),
      nowSeconds: NOW,
    };
    expect(verifyCall({ kind: "meta" }, ["app"], call)).toBe(true);
  });

  it("a TikTok signature older than five minutes is refused", () => {
    const signed = signCall(TIKTOK_WEBHOOK.verifier, "s", { a: 1 }, NOW);
    const late = NOW + TIKTOK_SIGNATURE_MAX_AGE_SECONDS + 1;
    const call = { rawBody: signed.rawBody, headers: headers(signed.headers), nowSeconds: late };
    expect(verifyCall(TIKTOK_WEBHOOK.verifier, ["s"], call)).toBe(false);
  });

  it("parses TikTok's t=,s= header and refuses a partial one", () => {
    expect(parseTiktokSignature("t=12,s=ab")).toEqual({ t: 12, s: "ab" });
    expect(parseTiktokSignature("s=ab")).toBeNull();
    expect(parseTiktokSignature("t=x,s=ab")).toBeNull();
    expect(parseTiktokSignature(null)).toBeNull();
  });

  it("the Google key goes into the body, also for a payload that is not an object", () => {
    const wrapped = signCall(GOOGLE_ADS_WEBHOOK.verifier, "k", [1, 2], NOW);
    expect(JSON.parse(wrapped.rawBody)).toEqual({ payload: [1, 2], google_key: "k" });
  });
});

describe("challengeAnswer", () => {
  const q = (o: Record<string, string>) => new URLSearchParams(o);
  it("echoes the challenge for the right token and mode", () => {
    const query = q({ "hub.mode": "subscribe", "hub.verify_token": "tok", "hub.challenge": "42" });
    expect(challengeAnswer(query, ["tok"])).toBe("42");
    expect(challengeAnswer(query, [null, undefined, "tok"])).toBe("42");
  });
  it("refuses a wrong token, another mode, no token or no challenge", () => {
    expect(
      challengeAnswer(
        q({ "hub.mode": "subscribe", "hub.verify_token": "x", "hub.challenge": "1" }),
        ["tok"],
      ),
    ).toBeNull();
    expect(
      challengeAnswer(q({ "hub.mode": "other", "hub.verify_token": "tok", "hub.challenge": "1" }), [
        "tok",
      ]),
    ).toBeNull();
    expect(
      challengeAnswer(q({ "hub.mode": "subscribe", "hub.challenge": "1" }), ["tok"]),
    ).toBeNull();
    expect(
      challengeAnswer(q({ "hub.mode": "subscribe", "hub.verify_token": "tok" }), ["tok"]),
    ).toBeNull();
    expect(
      challengeAnswer(
        q({ "hub.mode": "subscribe", "hub.verify_token": "tok", "hub.challenge": "1" }),
        [],
      ),
    ).toBeNull();
  });
});

describe("routeMetaCallback", () => {
  it("routes by object and field to the five sources", () => {
    const wa = routeMetaCallback({
      object: "whatsapp_business_account",
      entry: [{ id: "waba1", changes: [{ field: "messages", value: { m: 1 } }] }],
    });
    expect(wa.deliveries).toEqual([
      {
        source: "whatsapp",
        provider: "WHATSAPP",
        accountId: "waba1",
        payload: {
          object: "whatsapp_business_account",
          entry: [{ id: "waba1", changes: [{ field: "messages", value: { m: 1 } }] }],
        },
      },
    ]);

    const page = routeMetaCallback({
      object: "page",
      entry: [
        {
          id: "p1",
          time: 1,
          messaging: [{ message: { mid: "m1" } }],
          changes: [
            { field: "feed", value: { item: "comment" } },
            { field: "leadgen", value: { leadgen_id: "l1" } },
            { field: "ratings", value: {} },
          ],
        },
      ],
    });
    expect(page.deliveries.map((d) => [d.source, d.provider, d.accountId])).toEqual([
      ["facebook-messenger", "FACEBOOK", "p1"],
      ["meta-comments", "FACEBOOK", "p1"],
      ["meta-lead-ads", "FACEBOOK", "p1"],
    ]);
    expect(page.ignored).toBe(1);
    const messenger = page.deliveries[0]!.payload as { entry: Record<string, unknown>[] };
    expect(messenger.entry[0]).toEqual({
      id: "p1",
      time: 1,
      messaging: [{ message: { mid: "m1" } }],
    });
    const leads = page.deliveries[2]!.payload as { entry: { changes: unknown[] }[] };
    expect(leads.entry[0]!.changes).toEqual([{ field: "leadgen", value: { leadgen_id: "l1" } }]);

    const ig = routeMetaCallback({
      object: "instagram",
      entry: [
        { id: "ig1", messaging: [{ message: { mid: "x" } }] },
        {
          id: "ig1",
          changes: [
            { field: "comments", value: {} },
            { field: "messages", value: {} },
          ],
        },
      ],
    });
    expect(ig.deliveries.map((d) => [d.source, d.provider])).toEqual([
      ["instagram-dm", "INSTAGRAM"],
      ["meta-comments", "INSTAGRAM"],
    ]);
    // The two instagram-dm parts of the same account are one delivery with both entries.
    expect((ig.deliveries[0]!.payload as { entry: unknown[] }).entry).toHaveLength(2);
  });

  it("splits one payload with entries for two accounts, each keeping only its own", () => {
    const out = routeMetaCallback({
      object: "page",
      entry: [
        { id: "pA", messaging: [{ message: { mid: "a" } }] },
        { id: 123, messaging: [{ message: { mid: "b" } }] },
      ],
    });
    expect(out.deliveries.map((d) => d.accountId)).toEqual(["pA", "123"]);
    expect(JSON.stringify(out.deliveries[0]!.payload)).not.toContain('"b"');
    expect(JSON.stringify(out.deliveries[1]!.payload)).not.toContain('"a"');
  });

  it("ignores an unknown object, entries with no id and messaging on an object that has none", () => {
    expect(routeMetaCallback({ object: "user", entry: [{ id: "1" }] })).toEqual({
      deliveries: [],
      ignored: 1,
    });
    expect(routeMetaCallback(null)).toEqual({ deliveries: [], ignored: 1 });
    expect(routeMetaCallback({ object: "page", entry: [null, { time: 1 }] }).ignored).toBe(2);
    expect(
      routeMetaCallback({
        object: "whatsapp_business_account",
        entry: [{ id: "w", messaging: [{}, {}], changes: [{ field: 7 }] }],
      }),
    ).toEqual({ deliveries: [], ignored: 3 });
  });

  it("every route names a source in the registry", () => {
    for (const r of META_ROUTES) expect(sourceDefinition(r.source), r.source).toBeDefined();
  });
});

describe("routeTiktokCallback and routePlatformCallback", () => {
  it("routes by advertiser_id at the top or per entry", () => {
    expect(routeTiktokCallback({ advertiser_id: 77, lead: 1 }, "tiktok-leads").deliveries).toEqual([
      {
        source: "tiktok-leads",
        provider: "TIKTOK",
        accountId: "77",
        payload: { advertiser_id: 77, lead: 1 },
      },
    ]);
    const split = routeTiktokCallback(
      { entry: [{ advertiser_id: "a" }, { advertiser_id: "b" }, { advertiser_id: "a" }, {}] },
      "tiktok-leads",
    );
    expect(
      split.deliveries.map((d) => [d.accountId, (d.payload as { entry: unknown[] }).entry.length]),
    ).toEqual([
      ["a", 2],
      ["b", 1],
    ]);
    expect(split.ignored).toBe(1);
    expect(routeTiktokCallback({}, "t")).toEqual({ deliveries: [], ignored: 1 });
    expect(routeTiktokCallback("x", "t")).toEqual({ deliveries: [], ignored: 1 });
  });

  it("the Meta hub keeps every source; one Meta source's own address keeps only its part", () => {
    const payload = {
      object: "page",
      entry: [{ id: "p", messaging: [{}], changes: [{ field: "leadgen", value: {} }] }],
    };
    expect(routePlatformCallback("META", payload, "meta").deliveries).toHaveLength(2);
    const own = routePlatformCallback("META", payload, "meta-lead-ads");
    expect(own.deliveries.map((d) => d.source)).toEqual(["meta-lead-ads"]);
    expect(own.ignored).toBe(1);
    expect(
      routePlatformCallback("TIKTOK", { advertiser_id: "z" }, "tiktok-leads").deliveries,
    ).toHaveLength(1);
  });
});

describe("samplePayload", () => {
  const at = new Date("2026-12-03T10:00:00Z");
  const opts = { accountId: "acc", nonce: "n1", now: at, fixtures: { items: [{ a: 1 }] } };

  it("for a Meta source, a payload the router sends back to that source and account", () => {
    for (const key of META_SOURCES) {
      const spec = webhookSpecFor(sourceDefinition(key)!);
      const routed = routeMetaCallback(samplePayload(key, spec, opts));
      expect(
        routed.deliveries.map((d) => [d.source, d.accountId]),
        key,
      ).toEqual([[key, "acc"]]);
    }
  });

  it("for TikTok, the connected advertiser; for the rest, the fixture items with a fresh id", () => {
    const tiktok = samplePayload("tiktok-leads", TIKTOK_WEBHOOK, opts);
    expect(routeTiktokCallback(tiktok, "tiktok-leads").deliveries[0]?.accountId).toBe("acc");
    expect(samplePayload("hook", DEFAULT_WEBHOOK, opts)).toEqual({
      event: "test",
      id: "test_n1",
      sentAt: at.toISOString(),
      items: [{ a: 1 }],
    });
    expect(samplePayload("hook", DEFAULT_WEBHOOK, { ...opts, fixtures: {} })).toMatchObject({
      items: [],
    });
  });

  it("a recorded webhook fixture is sent as it is for a source with its own secret", () => {
    const recorded = { recorded: true };
    expect(
      samplePayload("hook", DEFAULT_WEBHOOK, { ...opts, fixtures: { webhook: recorded } }),
    ).toBe(recorded);
    expect(samplePayload("not-meta", META_WEBHOOK.page, opts)).toEqual({
      test: true,
      id: "test_n1",
    });
  });
});
