// leadgen module - the lead webhook receiver (E13-05): pure logic, unit-tested in service.test.ts.
// Signature checks for every verifier a source can declare, the GET challenge, the Meta router
// (one callback, five sources), the split of a platform payload by account, and the sample
// payload the "Send test webhook" button signs. No database and no environment: secrets, clocks
// and fixtures are arguments.

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

import type { ChannelProvider } from "@prisma/client";

import { DEFAULT_WEBHOOK } from "../sources/webhook-presets";
import type { AnySourceDefinition, WebhookSpec, WebhookVerifier } from "../sources/types";
import { LEAD_SECRET_PREFIX, META_HUB, TIKTOK_SIGNATURE_MAX_AGE_SECONDS } from "./types";

type Headers = { get(name: string): string | null };

// ---------- Which sources the receiver serves ----------

/** The source's receiver settings: its own, or the default HMAC with the organisation's secret. */
export function webhookSpecFor(def: AnySourceDefinition): WebhookSpec {
  return def.webhook ?? DEFAULT_WEBHOOK;
}

/**
 * Whether this receiver takes the source's calls: a webhook source that is either not built yet
 * (verified, logged and dropped until its parse ships) or built with a `load`. A built source
 * without one (web form, email, SMS, API: E9-09) has its own intake address.
 */
export function servedByReceiver(def: AnySourceDefinition | undefined): boolean {
  if (!def || def.mode !== "webhook") return false;
  return !def.built || def.load !== undefined;
}

// ---------- Secrets ----------

/** A new lead source secret: 32 random bytes, base64url, after a recognisable prefix. */
export function newLeadSourceSecret(): string {
  return LEAD_SECRET_PREFIX + randomBytes(32).toString("base64url");
}

/** What a lead source secret is sealed to (organisation and source), see `sealValue`. */
export function leadSecretContext(organisationId: string, key: string): string {
  return `lead-source-secret:${organisationId}:${key}`;
}

/** What a channel token is sealed to (organisation, provider and account). */
export function channelTokenContext(
  organisationId: string,
  provider: ChannelProvider,
  externalAccountId: string,
): string {
  return `channel-token:${organisationId}:${provider}:${externalAccountId}`;
}

// ---------- Signatures ----------

function hmac(secret: string, data: string): Buffer {
  return createHmac("sha256", secret).update(data, "utf8").digest();
}

/** Equal strings, compared in constant time for equal lengths. */
function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a, "utf8");
  const y = Buffer.from(b, "utf8");
  return x.length === y.length && timingSafeEqual(x, y);
}

function encode(buf: Buffer, encoding: "hex" | "base64"): string {
  return encoding === "hex" ? buf.toString("hex") : buf.toString("base64");
}

/** Parses `t=<unix>,s=<hex>` (TikTok); null when either part is missing. */
export function parseTiktokSignature(header: string | null): { t: number; s: string } | null {
  if (!header) return null;
  const parts = new Map(
    header.split(",").map((p) => {
      const i = p.indexOf("=");
      return [p.slice(0, i).trim(), p.slice(i + 1).trim()] as const;
    }),
  );
  const t = Number(parts.get("t"));
  const s = parts.get("s");
  return Number.isInteger(t) && t > 0 && s ? { t, s } : null;
}

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

/** Reads a top-level string field of a JSON body. */
function bodyField(rawBody: string, field: string): string | null {
  const json = parseJson(rawBody);
  if (typeof json !== "object" || json === null || Array.isArray(json)) return null;
  const v = (json as Record<string, unknown>)[field];
  return typeof v === "string" && v ? v : null;
}

/**
 * Whether the call is signed by one of `secrets` the way the verifier says. Every secret is
 * checked, so the time taken does not say which matched. No secret verifies nothing.
 */
export function verifyCall(
  verifier: WebhookVerifier,
  secrets: readonly string[],
  call: { rawBody: string; headers: Headers; nowSeconds: number },
): boolean {
  const usable = secrets.filter((s) => s.length > 0);
  if (!usable.length) return false;
  const check = (fn: (secret: string) => boolean) => usable.map(fn).some(Boolean);
  switch (verifier.kind) {
    case "hmac-sha256": {
      const got = call.headers.get(verifier.header)?.trim();
      if (!got || !got.startsWith(verifier.prefix)) return false;
      return check((s) =>
        safeEqual(got, verifier.prefix + encode(hmac(s, call.rawBody), verifier.encoding)),
      );
    }
    case "meta": {
      const got = call.headers.get("x-hub-signature-256")?.trim().toLowerCase();
      if (!got || !got.startsWith("sha256=")) return false;
      return check((s) => safeEqual(got, `sha256=${hmac(s, call.rawBody).toString("hex")}`));
    }
    case "tiktok": {
      const sig = parseTiktokSignature(call.headers.get(verifier.header));
      if (!sig) return false;
      if (Math.abs(call.nowSeconds - sig.t) > TIKTOK_SIGNATURE_MAX_AGE_SECONDS) return false;
      const got = sig.s.toLowerCase();
      return check((s) => safeEqual(got, hmac(s, `${sig.t}.${call.rawBody}`).toString("hex")));
    }
    case "body-key": {
      const got = bodyField(call.rawBody, verifier.field);
      if (!got) return false;
      return check((s) => safeEqual(got, s));
    }
  }
}

/**
 * A call signed with `secret` the way the verifier expects: the headers to send and the body
 * (a `body-key` verifier puts the key in the body). Used by the test button, the replay script
 * and the tests; the inverse of `verifyCall`.
 */
export function signCall(
  verifier: WebhookVerifier,
  secret: string,
  payload: unknown,
  nowSeconds: number,
): { rawBody: string; headers: Record<string, string> } {
  const base = { "content-type": "application/json" };
  if (verifier.kind === "body-key") {
    const body =
      typeof payload === "object" && payload !== null && !Array.isArray(payload)
        ? { ...(payload as Record<string, unknown>), [verifier.field]: secret }
        : { payload, [verifier.field]: secret };
    return { rawBody: JSON.stringify(body), headers: base };
  }
  const rawBody = JSON.stringify(payload);
  switch (verifier.kind) {
    case "hmac-sha256":
      return {
        rawBody,
        headers: {
          ...base,
          [verifier.header]: verifier.prefix + encode(hmac(secret, rawBody), verifier.encoding),
        },
      };
    case "meta":
      return {
        rawBody,
        headers: {
          ...base,
          "x-hub-signature-256": `sha256=${hmac(secret, rawBody).toString("hex")}`,
        },
      };
    case "tiktok":
      return {
        rawBody,
        headers: {
          ...base,
          [verifier.header]: `t=${nowSeconds},s=${hmac(secret, `${nowSeconds}.${rawBody}`).toString("hex")}`,
        },
      };
  }
}

/**
 * The GET subscription challenge (Meta's, and any provider that copies it): the challenge to
 * echo when `hub.mode` is subscribe and `hub.verify_token` is one of `tokens`, else null.
 */
export function challengeAnswer(
  query: URLSearchParams,
  tokens: readonly (string | undefined | null)[],
): string | null {
  if (query.get("hub.mode") !== "subscribe") return null;
  const token = query.get("hub.verify_token");
  const challenge = query.get("hub.challenge");
  if (!token || challenge === null) return null;
  const ok = tokens.filter((t): t is string => !!t).map((t) => safeEqual(t, token));
  return ok.some(Boolean) ? challenge : null;
}

// ---------- Meta: one callback, five sources ----------

/**
 * The Meta webhook's routing table: by `object`, then by the entry's change `field` (or
 * `messaging` for the Messenger platform's messaging events). The first match wins.
 */
export const META_ROUTES: readonly { object: string; field: string; source: string }[] = [
  { object: "whatsapp_business_account", field: "messages", source: "whatsapp" },
  { object: "page", field: "messaging", source: "facebook-messenger" },
  { object: "page", field: "feed", source: "meta-comments" },
  { object: "page", field: "leadgen", source: "meta-lead-ads" },
  { object: "instagram", field: "messaging", source: "instagram-dm" },
  { object: "instagram", field: "messages", source: "instagram-dm" },
  { object: "instagram", field: "comments", source: "meta-comments" },
  { object: "instagram", field: "mentions", source: "meta-comments" },
];

/** The kind of account a Meta entry's `id` is, by the payload's `object`. */
export const META_OBJECT_PROVIDER: Readonly<Record<string, ChannelProvider>> = {
  whatsapp_business_account: "WHATSAPP",
  page: "FACEBOOK",
  instagram: "INSTAGRAM",
};

/** The sources the Meta callback routes to. */
export const META_SOURCES: readonly string[] = [...new Set(META_ROUTES.map((r) => r.source))];

/** One organisation's (or one account's) share of a callback, for one source. */
export type RoutedDelivery = {
  source: string;
  provider: ChannelProvider;
  accountId: string;
  /** The payload in the provider's own shape, holding only this account's and source's part. */
  payload: unknown;
};

export type RoutedCallback = {
  deliveries: RoutedDelivery[];
  /** Entries or changes no route or account claimed (unknown object, field or no id). */
  ignored: number;
};

function asRecord(v: unknown): Record<string, unknown> | null {
  return typeof v === "object" && v !== null && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;
}

function idOf(v: unknown): string | null {
  if (typeof v === "string" && v.trim()) return v.trim();
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  return null;
}

function routeOf(object: string, field: string): string | null {
  return META_ROUTES.find((r) => r.object === object && r.field === field)?.source ?? null;
}

/**
 * Splits a Meta callback into one delivery per (source, account): each keeps Meta's shape
 * (`{object, entry: [...]}`) with only the entries, messaging events and changes that belong to
 * it, so a source's parse reads the standard format and never sees another account's data.
 */
export function routeMetaCallback(payload: unknown): RoutedCallback {
  const root = asRecord(payload);
  const object = typeof root?.object === "string" ? root.object : "";
  const provider = META_OBJECT_PROVIDER[object];
  const entries = Array.isArray(root?.entry) ? root.entry : [];
  if (!provider) return { deliveries: [], ignored: Math.max(entries.length, 1) };
  const groups = new Map<string, { source: string; accountId: string; entry: unknown[] }>();
  let ignored = 0;
  const add = (source: string, accountId: string, entry: Record<string, unknown>) => {
    const k = `${source}\u0000${accountId}`;
    const g = groups.get(k) ?? { source, accountId, entry: [] };
    g.entry.push(entry);
    groups.set(k, g);
  };
  for (const raw of entries) {
    const entry = asRecord(raw);
    const accountId = idOf(entry?.id);
    if (!entry || !accountId) {
      ignored += 1;
      continue;
    }
    const { messaging, changes, ...rest } = entry;
    if (Array.isArray(messaging) && messaging.length) {
      const source = routeOf(object, "messaging");
      if (source) add(source, accountId, { ...rest, messaging });
      else ignored += messaging.length;
    }
    if (Array.isArray(changes)) {
      const bySource = new Map<string, unknown[]>();
      for (const change of changes) {
        const field = asRecord(change)?.field;
        const source = typeof field === "string" ? routeOf(object, field) : null;
        if (!source) {
          ignored += 1;
          continue;
        }
        bySource.set(source, [...(bySource.get(source) ?? []), change]);
      }
      for (const [source, list] of bySource) add(source, accountId, { ...rest, changes: list });
    }
  }
  return {
    deliveries: [...groups.values()].map((g) => ({
      source: g.source,
      provider,
      accountId: g.accountId,
      payload: { object, entry: g.entry },
    })),
    ignored,
  };
}

/**
 * Splits a TikTok lead callback by advertiser: a top-level `advertiser_id`, or an `entry` list
 * whose items each carry one.
 */
export function routeTiktokCallback(payload: unknown, source: string): RoutedCallback {
  const root = asRecord(payload);
  if (!root) return { deliveries: [], ignored: 1 };
  if (Array.isArray(root.entry)) {
    const groups = new Map<string, unknown[]>();
    let ignored = 0;
    for (const raw of root.entry) {
      const id = idOf(asRecord(raw)?.advertiser_id);
      if (!id) {
        ignored += 1;
        continue;
      }
      groups.set(id, [...(groups.get(id) ?? []), raw]);
    }
    return {
      deliveries: [...groups].map(([accountId, entry]) => ({
        source,
        provider: "TIKTOK" as const,
        accountId,
        payload: { ...root, entry },
      })),
      ignored,
    };
  }
  const id = idOf(root.advertiser_id);
  return id
    ? { deliveries: [{ source, provider: "TIKTOK", accountId: id, payload }], ignored: 0 }
    : { deliveries: [], ignored: 1 };
}

/** The deliveries a platform-wide app's callback holds. */
export function routePlatformCallback(
  app: "META" | "TIKTOK",
  payload: unknown,
  source: string,
): RoutedCallback {
  if (app === "TIKTOK") return routeTiktokCallback(payload, source);
  const routed = routeMetaCallback(payload);
  // A call to one Meta source's own address keeps only what is that source's.
  if (source === META_HUB) return routed;
  const own = routed.deliveries.filter((d) => d.source === source);
  return { deliveries: own, ignored: routed.ignored + routed.deliveries.length - own.length };
}

// ---------- The test button's sample payload ----------

/**
 * A harmless sample call for the source, in its provider's shape, carrying `nonce` so it is
 * never a duplicate of an earlier test. `items` are the source's fixture items, for a source
 * whose parse reads them; a real provider payload is recorded under `fixtures/webhook.json`.
 */
export function samplePayload(
  key: string,
  spec: WebhookSpec,
  opts: {
    accountId: string | null;
    nonce: string;
    now: Date;
    fixtures: Readonly<Record<string, unknown>>;
  },
): unknown {
  const recorded = opts.fixtures.webhook;
  if (recorded !== undefined && spec.tenancy.kind === "org-slug") return recorded;
  const time = opts.now.getTime();
  const id = `test_${opts.nonce}`;
  const text = "Test webhook from BalloCRM Settings";
  const account = opts.accountId ?? "";
  if (spec.tenancy.kind === "platform" && spec.tenancy.app === "TIKTOK") {
    return {
      advertiser_id: account,
      test: true,
      lead_id: id,
      create_time: Math.floor(time / 1000),
    };
  }
  if (spec.tenancy.kind === "platform") {
    const route = META_ROUTES.find((r) => r.source === key);
    if (!route) return { test: true, id };
    const messaging = [
      {
        sender: { id: `test-sender-${opts.nonce}` },
        recipient: { id: account },
        timestamp: time,
        message: { mid: id, text },
      },
    ];
    const value =
      route.field === "messages"
        ? {
            messaging_product: "whatsapp",
            metadata: { phone_number_id: account },
            messages: [
              {
                id,
                from: "260970000000",
                timestamp: String(Math.floor(time / 1000)),
                type: "text",
                text: { body: text },
              },
            ],
          }
        : route.field === "leadgen"
          ? {
              leadgen_id: id,
              page_id: account,
              form_id: "test",
              created_time: Math.floor(time / 1000),
            }
          : {
              item: "comment",
              comment_id: id,
              message: text,
              created_time: Math.floor(time / 1000),
            };
    const entry =
      route.field === "messaging"
        ? { id: account, time, messaging }
        : { id: account, time, changes: [{ field: route.field, value }] };
    return { object: route.object, entry: [entry] };
  }
  return { event: "test", id, sentAt: opts.now.toISOString(), items: opts.fixtures.items ?? [] };
}
