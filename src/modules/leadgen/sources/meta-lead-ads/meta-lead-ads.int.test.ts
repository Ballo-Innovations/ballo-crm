import { createHmac } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { POST as hookPost } from "@/app/api/v1/webhooks/leads/[source]/route";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { ensureLeadSources, runSource } from "../../runner";
import { handleLeadWebhook, type LeadWebhookConfig } from "../../webhooks/handler";
import type { AnySourceDefinition } from "../types";
import leads from "./fixtures/leads.json";
import webhook from "./fixtures/webhook.json";
import { source } from "./index";
import { pendingOf } from "./mapping";
import { META_LEAD_ADS_LOG_ADAPTER } from "./source";

// E13-12 acceptance criteria, against a real database, through the webhook route and a run:
// - the leadgen webhook is fetched by leadgen id (the mock Graph adapter reading fixtures) and
//   becomes an ADS lead with company, name, email, phone, message, campaign and channelRef;
// - unmapped answers are kept on the lead notes;
// - a retry or a re-fetch makes no second lead;
// - a fetch failure is logged and retried on the next scheduled run from a stored pending id.

const TAG = `mla${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const SECRET = `${TAG}-meta-app-secret`;
const PAGE = `${TAG}-page`;
const AT = new Date("2026-12-03T10:00:00.000Z");
const CONFIG: LeadWebhookConfig = {
  key: undefined,
  metaAppSecret: SECRET,
  metaVerifyToken: undefined,
  tiktokAppSecret: undefined,
  mode: "mock",
};

let org: TestOrg;
const saved: Record<string, string | undefined> = {};

/** The recorded callback for our page, naming these leadgen ids. */
function callback(...leadgenIds: string[]) {
  const change = webhook.entry[0]!.changes[0]!;
  return {
    object: "page",
    entry: [
      {
        id: PAGE,
        time: 1796284800,
        changes: leadgenIds.map((id) => ({
          field: "leadgen",
          value: { ...change.value, leadgen_id: id, page_id: PAGE },
        })),
      },
    ],
  };
}

const sign = (body: string) =>
  `sha256=${createHmac("sha256", SECRET).update(body, "utf8").digest("hex")}`;

/** The source with extra Graph replies in its fixtures (a lead that comes back later). */
const withLeads = (extra: Record<string, unknown>): AnySourceDefinition => ({
  ...source,
  fixtures: { ...source.fixtures, leads: { ...leads, ...extra } },
});

function callHandler(payload: unknown, def: AnySourceDefinition = source) {
  const rawBody = JSON.stringify(payload);
  return handleLeadWebhook(
    {
      method: "POST",
      source: "meta",
      query: new URLSearchParams(),
      headers: { get: (n) => (n.toLowerCase() === "x-hub-signature-256" ? sign(rawBody) : null) },
      rawBody,
    },
    {
      definition: (key) => (key === source.key ? def : undefined),
      config: () => CONFIG,
      now: () => AT,
    },
  );
}

const adsLeads = () =>
  org.db.lead.findMany({
    where: { sourceKey: "meta-lead-ads" },
    select: {
      channel: true,
      channelRef: true,
      company: true,
      contactName: true,
      email: true,
      phone: true,
      campaign: true,
      notes: true,
    },
    orderBy: { channelRef: "asc" },
  });
const pending = async () =>
  pendingOf((await org.db.leadSource.findFirstOrThrow({ where: { key: "meta-lead-ads" } })).config);

beforeAll(async () => {
  for (const [k, v] of Object.entries({ META_APP_SECRET: SECRET, INTEGRATION_MODE: "mock" })) {
    saved[k] = process.env[k];
    process.env[k] = v;
  }
  org = await createTestOrg(TAG);
  await ensureLeadSources(org.db);
  await org.db.leadSource.updateMany({ where: { key: "meta-lead-ads" }, data: { enabled: true } });
  await org.db.channelConnection.create({
    data: { provider: "FACEBOOK", externalAccountId: PAGE },
  });
}, 120_000);

afterAll(async () => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  await org?.remove();
});

describe("Meta lead ads through the webhook route", () => {
  it("a signed leadgen callback is fetched by id and becomes an ADS lead", async () => {
    const body = JSON.stringify(callback("990000000000001"));
    const res = await hookPost(
      new Request("http://app.test/api/v1/webhooks/leads/meta", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-hub-signature-256": sign(body),
          "x-forwarded-for": "10.12.0.9",
        },
        body,
      }),
      { params: Promise.resolve({ source: "meta" }) },
    );
    expect(res.status).toBe(200);
    const [lead, ...rest] = await adsLeads();
    expect(rest).toHaveLength(0);
    expect(lead).toMatchObject({
      channel: "ADS",
      channelRef: "990000000000001",
      company: "Kitwe Copper Haulage Ltd",
      contactName: "Mwila Banda",
      email: "mwila.banda@kitwe-copper-haulage.example.zm",
      campaign: "Business fibre Copperbelt / Fibre quote request",
    });
    expect(lead?.phone).toMatch(/971234567$/);
    // Unmapped answers are kept on the notes.
    expect(lead?.notes).toContain("Job title: Operations manager");
    expect(lead?.notes).toContain("How many sites: 3");
  });

  it("a provider retry is a duplicate: no second lead and no second fetch", async () => {
    const res = await callHandler(callback("990000000000001"));
    expect(res.status).toBe(200);
    expect(await adsLeads()).toHaveLength(1);
    expect(await pending()).toEqual([]);
  });
});

describe("a fetch that fails is retried on the next scheduled run", () => {
  it("the failure is logged and the id is kept as pending; nothing is made yet", async () => {
    const res = await callHandler(callback("990000000000009", "990000000000002"));
    expect(res.status).toBe(200);
    expect((await adsLeads()).map((l) => l.channelRef)).toEqual([
      "990000000000001",
      "990000000000002",
    ]);
    expect(await pending()).toMatchObject([
      { leadgenId: "990000000000009", attempts: 1, lastError: "Service temporarily unavailable" },
    ]);
    const logs = await org.db.integrationLog.findMany({
      where: { adapter: META_LEAD_ADS_LOG_ADAPTER },
    });
    expect(logs.map((l) => l.status)).toEqual(["FAILED"]);
    expect(logs[0]?.payload).toMatchObject({ leadgenId: "990000000000009", outcome: "pending" });
  });

  it("an id the Graph API does not know is logged and dropped, not kept for ever", async () => {
    await callHandler(callback(`${TAG}-gone`));
    expect((await pending()).map((p) => p.leadgenId)).toEqual(["990000000000009"]);
    const dropped = await org.db.integrationLog.count({
      where: {
        adapter: META_LEAD_ADS_LOG_ADAPTER,
        payload: { path: ["outcome"], equals: "dropped" },
      },
    });
    expect(dropped).toBe(1);
  });

  it("the scheduled run fetches the pending id again and makes the lead once", async () => {
    const back = withLeads({
      "990000000000009": {
        ...leads["990000000000002"],
        id: "990000000000009",
        field_data: [
          { name: "full_name", values: ["Natasha Zulu"] },
          { name: "email", values: ["natasha@ndola-cold-chain.example.zm"] },
          { name: "company_name", values: ["Ndola Cold Chain"] },
        ],
      },
    });
    const later = new Date(AT.getTime() + 20 * 60_000);
    const run = await runSource(org.id, "meta-lead-ads", {
      now: later,
      deps: { definition: () => back, mode: () => "mock" },
    });
    expect(run).toMatchObject({ status: "OK", fetched: 1, created: 1 });
    expect(await pending()).toEqual([]);
    expect((await adsLeads()).find((l) => l.channelRef === "990000000000009")).toMatchObject({
      company: "Ndola Cold Chain",
      contactName: "Natasha Zulu",
    });

    // A later run, or the same callback again, re-fetches nothing and makes no second lead.
    const again = await runSource(org.id, "meta-lead-ads", {
      now: new Date(later.getTime() + 20 * 60_000),
      deps: { definition: () => back, mode: () => "mock" },
    });
    expect(again).toMatchObject({ status: "OK", fetched: 0 });
    await callHandler(callback("990000000000009"), back);
    expect(await adsLeads()).toHaveLength(3);
  });
});
