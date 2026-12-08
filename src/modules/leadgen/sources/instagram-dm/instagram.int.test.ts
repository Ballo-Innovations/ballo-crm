import { createHmac } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { POST as hookPost } from "@/app/api/v1/webhooks/leads/[source]/route";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { ensureLeadSources } from "../../runner";
import echoReceipts from "./fixtures/echo-receipts.json";
import message from "./fixtures/message.json";

// E13-11 acceptance criteria for Instagram DMs through the webhook route, against a real
// database, driven by the recorded payloads in fixtures/: a story reply with no email or phone
// becomes a Suggested INSTAGRAM lead (sender id as an INSTAGRAM identity, message id as
// channelRef, name Unknown in mock mode); a message request with a phone becomes a lead with that
// phone; echoes and read receipts create nothing; a retry adds nothing.

const TAG = `igd${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const META_SECRET = `${TAG}-meta-app-secret`;
const IG = `${TAG}-ig`;
const ENV = {
  META_APP_SECRET: META_SECRET,
  META_VERIFY_TOKEN: `${TAG}-verify`,
  LEADGEN_ENCRYPTION_KEY: `${TAG}-leadgen-encryption-key-at-least-32-chars`,
} as const;
const saved: Record<string, string | undefined> = {};
let a: TestOrg;

async function viaRoute(payload: unknown) {
  const body = JSON.stringify(payload).replaceAll("17841400123456789", IG);
  const res = await hookPost(
    new Request("http://app.test/api/v1/webhooks/leads/instagram-dm", {
      method: "POST",
      body,
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": `10.3.${Math.floor(Math.random() * 250)}.7`,
        "x-hub-signature-256": `sha256=${createHmac("sha256", META_SECRET).update(body, "utf8").digest("hex")}`,
      },
    }),
    { params: Promise.resolve({ source: "instagram-dm" }) },
  );
  return { status: res.status, body: (await res.json()) as { data?: Record<string, number> } };
}

const leads = () =>
  a.db.lead.findMany({
    where: { channel: "INSTAGRAM" },
    include: { identities: true, messages: true },
    orderBy: { createdAt: "asc" },
  });

beforeAll(async () => {
  for (const [k, v] of Object.entries(ENV)) {
    saved[k] = process.env[k];
    process.env[k] = v;
  }
  a = await createTestOrg(`${TAG}-a`);
  await ensureLeadSources(a.db);
  await a.db.leadSource.updateMany({ where: { key: "instagram-dm" }, data: { enabled: true } });
  await a.db.channelConnection.create({ data: { provider: "INSTAGRAM", externalAccountId: IG } });
}, 120_000);

afterAll(async () => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  await a?.remove();
});

describe("Instagram messages through the webhook route", () => {
  it("a story reply and a message request each become an INSTAGRAM lead", async () => {
    const res = await viaRoute(message);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ fetched: 2 });
    const [story, request, ...rest] = await leads();
    expect(rest).toEqual([]);
    expect(story).toMatchObject({
      status: "SUGGESTED",
      sourceKey: "instagram-dm",
      contactName: "Unknown contact",
      phone: null,
    });
    expect(story!.identities).toContainEqual(
      expect.objectContaining({ kind: "INSTAGRAM", value: "1029384756473829" }),
    );
    expect(story!.messages[0]!.body).toMatch(/^\[Story reply\]/);
    expect(request).toMatchObject({ phone: "+260966112233" });
  });

  it("echoes, read receipts and a retry create nothing", async () => {
    for (const payload of [echoReceipts, message]) {
      const res = await viaRoute(payload);
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ created: 0, merged: 0 });
    }
    expect(await leads()).toHaveLength(2);
    expect(await a.db.leadMessage.count({ where: { channel: "INSTAGRAM" } })).toBe(2);
  });
});
