import { createHmac } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";

import { GET as hookGet, POST as hookPost } from "@/app/api/v1/webhooks/leads/[source]/route";
import type { SessionUser } from "@/lib/auth";
import { sealValue } from "@/modules/integrations/webhook-secrets/service";
import type { IntakeItem } from "@/modules/pipeline/intake/types";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { ensureLeadSources } from "../runner";
import { defineSource } from "../sources/define";
import { sourceDefinition } from "../sources/registry";
import type { AnySourceDefinition, SourceParser } from "../sources/types";
import { META_WEBHOOK } from "../sources/webhook-presets";
import { handleLeadWebhook, type LeadWebhookConfig } from "./handler";
import { generateLeadSourceSecret, sendTestLeadWebhook } from "./mutations";
import { leadSecretContext } from "./service";
import { LEAD_WEBHOOK_LOG_ADAPTER, UNAUTHENTICATED_BODY } from "./types";

// E13-05 acceptance criteria, against a real database:
// - GET and POST /api/v1/webhooks/leads/[source] find the source and verify the call with the
//   verifier it declares (HMAC with the organisation's secret, Meta's X-Hub-Signature-256, the
//   verify-token challenge on GET); a bad or missing signature is 401 and writes nothing;
// - every accepted call writes an IntegrationLog row; the payload goes to the source's parse and
//   then ingestLead; a provider retry is a duplicate, not a new lead;
// - one Meta callback routes by object and field to the source that owns it;
// - the organisation is ?org=<slug>, or the account id in ChannelConnection for Meta; an unknown
//   slug or unconnected account is answered exactly like a bad signature;
// - one Meta payload with entries for two organisations is split so each lands only in its own;
// - a source with no secret answers 503 "not set up"; the Integrations tab's test button.

const TAG = `lwh${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const KEY = `${TAG}-leadgen-encryption-key-at-least-32-chars`;
const META_SECRET = `${TAG}-meta-app-secret`;
const VERIFY = `${TAG}-verify`;
const HOOK = `${TAG}-hook`;
const AT = new Date("2026-12-03T09:00:00.000Z");
const CONFIG: LeadWebhookConfig = {
  key: KEY,
  metaAppSecret: META_SECRET,
  metaVerifyToken: VERIFY,
  tiktokAppSecret: undefined,
};

let a: TestOrg;
let b: TestOrg;
let adminA: SessionUser;
const saved: Record<string, string | undefined> = {};
const ENV = {
  LEADGEN_ENCRYPTION_KEY: KEY,
  META_APP_SECRET: META_SECRET,
  META_VERIFY_TOKEN: VERIFY,
} as const;

/** What each fake source's parse was handed, by organisation. */
const seen: { source: string; organisationId: string; payload: unknown }[] = [];

function fakeSource(
  key: string,
  parse: SourceParser,
  over: Partial<AnySourceDefinition> = {},
): AnySourceDefinition {
  return defineSource({
    key,
    label: key,
    channel: "WEB_FORM",
    mode: "webhook",
    ticket: "E13-05",
    reviewFirst: false,
    plan: "ALL",
    defaultIntervalMinutes: null,
    built: true,
    configSchema: z.looseObject({}),
    defaultConfig: {},
    fixtures: {},
    load: async () => ({ parse }),
    ...(over as object),
  });
}

/** `{items: [{id, company}]}` -> one lead each, referenced by the provider's id. */
const hook = fakeSource(HOOK, (payload) => {
  const p = payload as { items?: { id: string; company: string }[]; broken?: boolean };
  if (p.broken) throw new Error("Unexpected payload");
  return (p.items ?? []).map((i): IntakeItem => ({
    channel: "WEB_FORM",
    channelRef: i.id,
    company: i.company,
    contactName: "Mwila Banda",
    email: `${i.id}@${TAG}.example.zm`,
    message: "Please call me about fibre.",
  }));
});

/** A Meta source's parse: one lead per messaging event or change, by its id. */
function metaSource(key: string, channel: "FACEBOOK" | "WHATSAPP" | "ADS"): AnySourceDefinition {
  return fakeSource(
    key,
    (payload, ctx) => {
      seen.push({ source: key, organisationId: ctx.organisationId, payload });
      const entries = (payload as { entry: Record<string, unknown>[] }).entry;
      return entries.flatMap((e) => {
        const events = [
          ...((e.messaging as { message: { mid: string } }[] | undefined) ?? []).map(
            (m) => m.message.mid,
          ),
          ...((e.changes as { value: { id: string } }[] | undefined) ?? []).map((c) => c.value.id),
        ];
        return events.map((id): IntakeItem => ({
          channel,
          channelRef: id,
          company: `${TAG} ${id}`,
          contactName: "Chanda Phiri",
          email: `${id}@${TAG}.example.zm`,
        }));
      });
    },
    { plan: "GROWTH", webhook: META_WEBHOOK.page },
  );
}

const FAKES = new Map<string, AnySourceDefinition>([
  [HOOK, hook],
  ["whatsapp", metaSource("whatsapp", "WHATSAPP")],
  ["facebook-messenger", metaSource("facebook-messenger", "FACEBOOK")],
  ["meta-lead-ads", metaSource("meta-lead-ads", "ADS")],
]);
const definition = (key: string) => FAKES.get(key) ?? sourceDefinition(key);
const deps = { definition, config: () => CONFIG, now: () => AT };

const sign = (secret: string, body: string) =>
  `sha256=${createHmac("sha256", secret).update(body, "utf8").digest("hex")}`;

function headers(h: Record<string, string>) {
  return { get: (n: string) => h[n.toLowerCase()] ?? null };
}

/** A call to the fake own-secret source through the handler. */
function callHook(slug: string | null, body: string, signature: string | null) {
  const query = new URLSearchParams(slug ? { org: slug } : {});
  return handleLeadWebhook(
    {
      method: "POST",
      source: HOOK,
      query,
      headers: headers(signature ? { "x-signature": signature } : {}),
      rawBody: body,
    },
    deps,
  );
}

/** A Meta callback through the handler (the hub address unless `source` says otherwise). */
function callMeta(payload: unknown, secret = META_SECRET, source = "meta") {
  const body = JSON.stringify(payload);
  return handleLeadWebhook(
    {
      method: "POST",
      source,
      query: new URLSearchParams(),
      headers: headers({ "x-hub-signature-256": sign(secret, body) }),
      rawBody: body,
    },
    deps,
  );
}

const logs = (org: TestOrg) =>
  org.db.integrationLog.findMany({
    where: { adapter: LEAD_WEBHOOK_LOG_ADAPTER },
    orderBy: { at: "asc" },
  });
const leadsOf = (org: TestOrg, sourceKey: string) =>
  org.db.lead.findMany({
    where: { sourceKey },
    select: { channelRef: true },
    orderBy: { channelRef: "asc" },
  });

function routeReq(path: string, init: RequestInit = {}) {
  return new Request(`http://app.test/api/v1/webhooks/leads/${path}`, {
    ...init,
    headers: {
      "content-type": "application/json",
      "x-forwarded-for": `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.9`,
      ...(init.headers as Record<string, string> | undefined),
    },
  });
}
const params = (source: string) => ({ params: Promise.resolve({ source }) });

beforeAll(async () => {
  for (const [k, v] of Object.entries(ENV)) {
    saved[k] = process.env[k];
    process.env[k] = v;
  }
  a = await createTestOrg(`${TAG}-a`);
  b = await createTestOrg(`${TAG}-b`);
  adminA = await a.user("admin", "ADMIN");
  for (const org of [a, b]) {
    await ensureLeadSources(org.db);
    await org.db.leadSource.updateMany({
      where: { key: { in: ["whatsapp", "facebook-messenger", "meta-lead-ads"] } },
      data: { enabled: true },
    });
  }
  // A has its own secret for the fake source; B has the source but no secret.
  await a.db.leadSource.create({
    data: {
      key: HOOK,
      enabled: true,
      secret: sealValue(`${TAG}-secret-a`, KEY, leadSecretContext(a.id, HOOK)),
    },
  });
  await b.db.leadSource.create({ data: { key: HOOK, enabled: true } });
  // Meta accounts: A has a page and a WhatsApp account, B a page.
  await a.db.channelConnection.createMany({
    data: [
      { provider: "FACEBOOK", externalAccountId: `${TAG}-pA` },
      { provider: "WHATSAPP", externalAccountId: `${TAG}-wA` },
    ],
  });
  await b.db.channelConnection.create({
    data: { provider: "FACEBOOK", externalAccountId: `${TAG}-pB` },
  });
}, 120_000);

afterAll(async () => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  await b?.remove();
  await a?.remove();
});

describe("a source verified with the organisation's own secret", () => {
  const body = JSON.stringify({ items: [{ id: `${TAG}-m1`, company: `${TAG} Kitwe Mills` }] });

  it("a good signature: parsed, ingested, logged and recorded as a run", async () => {
    const res = await callHook(a.slug, body, sign(`${TAG}-secret-a`, body));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ data: { fetched: 1, created: 1, duplicate: 0 } });
    expect(await leadsOf(a, HOOK)).toEqual([{ channelRef: `${TAG}-m1` }]);
    const log = await logs(a);
    expect(log.map((l) => [l.direction, l.status])).toEqual([["IN", "OK"]]);
    expect(await a.db.leadSourceRun.count({ where: { sourceKey: HOOK, created: 1 } })).toBe(1);
  });

  it("a provider retry is a duplicate, not a new lead", async () => {
    const res = await callHook(a.slug, body, sign(`${TAG}-secret-a`, body));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ data: { fetched: 1, created: 0, duplicate: 1 } });
    expect(await leadsOf(a, HOOK)).toHaveLength(1);
  });

  it("a bad, missing or other organisation's signature, or an unknown slug: the same 401, nothing written", async () => {
    const before = (await logs(a)).length;
    const other = JSON.stringify({ items: [{ id: `${TAG}-m2`, company: "x" }] });
    const answers = [
      await callHook(a.slug, other, sign("wrong", other)),
      await callHook(a.slug, other, null),
      await callHook(a.slug, other, sign(`${TAG}-secret-a`, body)),
      await callHook(`${TAG}-nobody`, other, sign(`${TAG}-secret-a`, other)),
      await callHook(null, other, sign(`${TAG}-secret-a`, other)),
    ];
    for (const res of answers) {
      expect(res.status).toBe(401);
      expect(res.body).toEqual(UNAUTHENTICATED_BODY);
    }
    expect((await logs(a)).length).toBe(before);
    expect(await leadsOf(a, HOOK)).toHaveLength(1);
  });

  it("an organisation with no secret for the source answers 503 not set up", async () => {
    const res = await callHook(b.slug, body, sign(`${TAG}-secret-a`, body));
    expect(res.status).toBe(503);
    expect(res.body).toMatchObject({ error: { code: "NOT_SET_UP" } });
    expect(await logs(b)).toHaveLength(0);
  });

  it("a payload the source cannot read is 400 and logged as REJECTED", async () => {
    const broken = JSON.stringify({ broken: true });
    const res = await callHook(a.slug, broken, sign(`${TAG}-secret-a`, broken));
    expect(res.status).toBe(400);
    expect((await logs(a)).at(-1)?.status).toBe("REJECTED");
  });

  it("a source the organisation switched off is accepted (202), logged and not ingested", async () => {
    await a.db.leadSource.updateMany({ where: { key: HOOK }, data: { enabled: false } });
    const off = JSON.stringify({ items: [{ id: `${TAG}-m3`, company: "x" }] });
    const res = await callHook(a.slug, off, sign(`${TAG}-secret-a`, off));
    await a.db.leadSource.updateMany({ where: { key: HOOK }, data: { enabled: true } });
    expect(res.status).toBe(202);
    expect((await logs(a)).at(-1)?.status).toBe("DISABLED");
    expect(await leadsOf(a, HOOK)).toHaveLength(1);
  });
});

describe("the Meta app's one callback", () => {
  it("routes by object and field, and splits two organisations' entries", async () => {
    seen.length = 0;
    const res = await callMeta({
      object: "page",
      entry: [
        { id: `${TAG}-pA`, time: 1, messaging: [{ message: { mid: `${TAG}-mA` } }] },
        { id: `${TAG}-pB`, time: 1, messaging: [{ message: { mid: `${TAG}-mB` } }] },
        { id: `${TAG}-pA`, time: 1, changes: [{ field: "leadgen", value: { id: `${TAG}-lA` } }] },
        { id: `${TAG}-pX`, time: 1, messaging: [{ message: { mid: `${TAG}-mX` } }] },
      ],
    });
    expect(res.status).toBe(200);
    expect(await leadsOf(a, "facebook-messenger")).toEqual([{ channelRef: `${TAG}-mA` }]);
    expect(await leadsOf(a, "meta-lead-ads")).toEqual([{ channelRef: `${TAG}-lA` }]);
    expect(await leadsOf(b, "facebook-messenger")).toEqual([{ channelRef: `${TAG}-mB` }]);
    expect(await leadsOf(b, "meta-lead-ads")).toEqual([]);
    // Each organisation's parse saw only its own entries; nobody saw the unconnected page.
    for (const s of seen) {
      const text = JSON.stringify(s.payload);
      if (s.organisationId === a.id) expect(text).not.toContain(`${TAG}-mB`);
      if (s.organisationId === b.id) expect(text).not.toContain(`${TAG}-mA`);
      expect(text).not.toContain(`${TAG}-mX`);
    }
    expect((await logs(a)).filter((l) => l.status === "OK").length).toBeGreaterThanOrEqual(2);
    expect((await logs(b)).map((l) => l.status)).toEqual(["OK"]);
  });

  it("a WhatsApp change goes to the whatsapp source; a retry is a duplicate", async () => {
    const payload = {
      object: "whatsapp_business_account",
      entry: [{ id: `${TAG}-wA`, changes: [{ field: "messages", value: { id: `${TAG}-wa1` } }] }],
    };
    expect((await callMeta(payload)).status).toBe(200);
    const again = await callMeta(payload);
    expect(again.body).toMatchObject({ data: { duplicate: 1, created: 0 } });
    expect(await leadsOf(a, "whatsapp")).toEqual([{ channelRef: `${TAG}-wa1` }]);
  });

  it("only unconnected accounts, or a bad signature: 401 and nothing written", async () => {
    const before = [(await logs(a)).length, (await logs(b)).length];
    const lonely = {
      object: "page",
      entry: [{ id: `${TAG}-pX`, messaging: [{ message: { mid: "z" } }] }],
    };
    const unknown = await callMeta(lonely);
    const forged = await callMeta(
      { object: "page", entry: [{ id: `${TAG}-pA`, messaging: [{ message: { mid: "f" } }] }] },
      "not-the-app-secret",
    );
    for (const res of [unknown, forged]) {
      expect(res.status).toBe(401);
      expect(res.body).toEqual(UNAUTHENTICATED_BODY);
    }
    expect([(await logs(a)).length, (await logs(b)).length]).toEqual(before);
  });

  it("without the app secret the Meta callback is 503 not set up", async () => {
    const res = await handleLeadWebhook(
      {
        method: "POST",
        source: "meta",
        query: new URLSearchParams(),
        headers: headers({}),
        rawBody: "{}",
      },
      { ...deps, config: () => ({ ...CONFIG, metaAppSecret: undefined }) },
    );
    expect(res.status).toBe(503);
  });
});

describe("the route", () => {
  it("answers the Meta verify-token challenge on GET, and 401 for a wrong token", async () => {
    const ok = await hookGet(
      routeReq(`meta?hub.mode=subscribe&hub.verify_token=${VERIFY}&hub.challenge=8231`),
      params("meta"),
    );
    expect(ok.status).toBe(200);
    expect(await ok.text()).toBe("8231");
    const bad = await hookGet(
      routeReq("meta?hub.mode=subscribe&hub.verify_token=nope&hub.challenge=1"),
      params("meta"),
    );
    expect(bad.status).toBe(401);
  });

  it("404 for a key that is not a webhook source served here", async () => {
    for (const key of ["nope", "email", "tenders"]) {
      const res = await hookPost(routeReq(key, { method: "POST", body: "{}" }), params(key));
      expect(res.status, key).toBe(404);
    }
  });

  it("a registered source not built yet: 503 until it has a secret, then verified, logged, dropped", async () => {
    const body = JSON.stringify({ hello: "events" });
    const first = await hookPost(
      routeReq(`events?org=${a.slug}`, {
        method: "POST",
        body,
        headers: { "x-signature": sign("x", body) },
      }),
      params("events"),
    );
    expect(first.status).toBe(503);

    const { secret } = await generateLeadSourceSecret(adminA, { key: "events" });
    const row = await a.db.leadSource.findFirstOrThrow({ where: { key: "events" } });
    expect(row.secret).not.toContain(secret);
    const signed = await hookPost(
      routeReq(`events?org=${a.slug}`, {
        method: "POST",
        body,
        headers: { "x-signature": sign(secret, body) },
      }),
      params("events"),
    );
    expect(signed.status).toBe(202);
    expect((await logs(a)).at(-1)).toMatchObject({ status: "NOT_BUILT" });

    const challenge = await hookGet(
      routeReq(
        `events?org=${a.slug}&hub.mode=subscribe&hub.verify_token=${secret}&hub.challenge=77`,
      ),
      params("events"),
    );
    expect(await challenge.text()).toBe("77");
  });

  it("a platform app source cannot have an own secret", async () => {
    await expect(generateLeadSourceSecret(adminA, { key: "whatsapp" })).rejects.toMatchObject({
      code: "VALIDATION",
    });
  });
});

describe("Send test webhook", () => {
  it("signs a sample like the provider and goes through the real receiver", async () => {
    const own = await sendTestLeadWebhook(
      adminA,
      { key: "events" },
      { config: CONFIG, mode: "live", now: AT },
    );
    expect(own).toMatchObject({ status: 202, accepted: true });
    const meta = await sendTestLeadWebhook(
      adminA,
      { key: "facebook-messenger" },
      { config: CONFIG, mode: "live", now: AT, receiver: { definition } },
    );
    expect(meta).toMatchObject({ status: 200, accepted: true });
  });

  it("says what is missing: a secret, a connected account", async () => {
    const adminB = await b.user("admin", "ADMIN");
    await expect(
      sendTestLeadWebhook(adminB, { key: "events" }, { config: CONFIG, mode: "live" }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(
      sendTestLeadWebhook(adminB, { key: "whatsapp" }, { config: CONFIG, mode: "live" }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
  });
});
