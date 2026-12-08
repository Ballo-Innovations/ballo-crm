import { createHmac } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { POST as hookPost } from "@/app/api/v1/webhooks/leads/[source]/route";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { ensureLeadSources } from "../../runner";
import { handleLeadWebhook } from "../../webhooks/handler";
import contactDetails from "./fixtures/contact-details.json";
import echoReceipts from "./fixtures/echo-receipts.json";
import message from "./fixtures/message.json";

// E13-11 acceptance criteria for Facebook Messenger through the webhook route, against a real
// database, driven by the recorded payloads in fixtures/:
// - a first message with no email or phone creates a FACEBOOK lead in Suggested, the sender id
//   as a MESSENGER identity and the message id as channelRef; the name is Unknown when the
//   profile cannot be read (mock mode) and read through the profile lookup when it can;
// - later messages join the same lead; an email or phone written in one is picked up;
// - echoes of our replies and delivery or read receipts create nothing; a retry adds nothing.

const TAG = `fbm${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const META_SECRET = `${TAG}-meta-app-secret`;
const PAGE = `${TAG}-page`;
const ENV = {
  META_APP_SECRET: META_SECRET,
  META_VERIFY_TOKEN: `${TAG}-verify`,
  LEADGEN_ENCRYPTION_KEY: `${TAG}-leadgen-encryption-key-at-least-32-chars`,
} as const;
const saved: Record<string, string | undefined> = {};
let a: TestOrg;

/** The recorded payload, for this test's Page, with ids made unique to this run. */
function forPage(payload: unknown, page = PAGE): string {
  const text = JSON.stringify(payload)
    .replaceAll("108765432109876", page)
    .replaceAll("6512398745632101", `${TAG}-psid`);
  return text;
}

const sign = (body: string) =>
  `sha256=${createHmac("sha256", META_SECRET).update(body, "utf8").digest("hex")}`;

async function viaRoute(payload: unknown) {
  const body = forPage(payload);
  const res = await hookPost(
    new Request("http://app.test/api/v1/webhooks/leads/meta", {
      method: "POST",
      body,
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": `10.2.${Math.floor(Math.random() * 250)}.7`,
        "x-hub-signature-256": sign(body),
      },
    }),
    { params: Promise.resolve({ source: "meta" }) },
  );
  return { status: res.status, body: (await res.json()) as { data?: Record<string, number> } };
}

const lead = () =>
  a.db.lead.findMany({
    where: { channel: "FACEBOOK" },
    include: { messages: { orderBy: { sentAt: "asc" } }, identities: true },
  });

beforeAll(async () => {
  for (const [k, v] of Object.entries(ENV)) {
    saved[k] = process.env[k];
    process.env[k] = v;
  }
  a = await createTestOrg(`${TAG}-a`);
  await ensureLeadSources(a.db);
  await a.db.leadSource.updateMany({
    where: { key: "facebook-messenger" },
    data: { enabled: true },
  });
  await a.db.channelConnection.create({ data: { provider: "FACEBOOK", externalAccountId: PAGE } });
}, 120_000);

afterAll(async () => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  await a?.remove();
});

describe("Messenger messages through the webhook route", () => {
  it("a first message with no email or phone: a Suggested FACEBOOK lead, name Unknown", async () => {
    const res = await viaRoute(message);
    expect(res.status).toBe(200);
    // The text creates the lead; the photo that follows joins it.
    expect(res.body.data).toMatchObject({ fetched: 2, merged: 1 });
    const [only, ...rest] = await lead();
    expect(rest).toEqual([]);
    expect(only).toMatchObject({
      status: "SUGGESTED",
      sourceKey: "facebook-messenger",
      contactName: "Unknown contact",
      email: null,
      phone: null,
      channelRef: "m_AbC1dEf2GhI3jKl4MnO5pQr6StU7vWx8YzA9bCd0EfG1hIj2KlM3nOp4QrS5tUv6WxY7zA",
    });
    expect(only!.identities).toContainEqual(
      expect.objectContaining({ kind: "MESSENGER", value: `${TAG}-psid` }),
    );
    expect(only!.messages.map((m) => m.body)).toEqual([
      "Muli bwanji, do you install internet for lodges in Livingstone?",
      "[Photo]",
    ]);
  });

  it("echoes of our reply, delivery and read receipts and a retry create nothing", async () => {
    for (const payload of [echoReceipts, message]) {
      const res = await viaRoute(payload);
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ created: 0, merged: 0 });
    }
    const [only] = await lead();
    expect(only!.messages).toHaveLength(2);
  });

  it("a later message joins the same lead and its email and phone are picked up", async () => {
    const res = await viaRoute(contactDetails);
    expect(res.body.data).toMatchObject({ fetched: 1, merged: 1 });
    const all = await lead();
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({
      email: "bupe.lungu@zambezi-lodge.co.zm",
      phone: "+260977456789",
    });
  });

  it("names the sender through the profile lookup when the profile can be read", async () => {
    const body = forPage(message, PAGE)
      .replaceAll(`${TAG}-psid`, `${TAG}-psid2`)
      .replace(/"mid":"m_/g, `"mid":"${TAG}_m_`);
    const asked: string[] = [];
    const res = await handleLeadWebhook(
      {
        method: "POST",
        source: "facebook-messenger",
        query: new URLSearchParams(),
        headers: { get: (n: string) => (n === "x-hub-signature-256" ? sign(body) : null) },
        rawBody: body,
      },
      {
        graph: () => async (provider, path) => {
          asked.push(`${provider}${path}`);
          return { first_name: "Bupe", last_name: "Lungu" };
        },
      },
    );
    expect(res.status).toBe(200);
    expect(asked).toEqual([`FACEBOOK/${TAG}-psid2`]);
    const named = await a.db.lead.findFirstOrThrow({
      where: { identities: { some: { kind: "MESSENGER", value: `${TAG}-psid2` } } },
    });
    expect(named.contactName).toBe("Bupe Lungu");
  });
});
