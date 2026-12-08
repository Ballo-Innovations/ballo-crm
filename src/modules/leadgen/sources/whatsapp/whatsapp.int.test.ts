import { createHmac } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { POST as hookPost } from "@/app/api/v1/webhooks/leads/[source]/route";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { ensureLeadSources } from "../../runner";
import media from "./fixtures/message-media.json";
import status from "./fixtures/status.json";
import text from "./fixtures/message-text.json";

// E13-10 acceptance criteria through the webhook route, against a real database, driven by the
// recorded Cloud API payloads in fixtures/:
// - an unknown number creates a WHATSAPP lead with the phone, profile name and message id;
// - the conversation is kept as LeadMessage rows; a later message joins the open lead;
// - a known contact's message is logged on their account, not a lead;
// - a retry adds nothing; status callbacks create no lead.

const TAG = `wa${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const META_SECRET = `${TAG}-meta-app-secret`;
const WABA = `${TAG}-waba`;
const ENV = {
  META_APP_SECRET: META_SECRET,
  META_VERIFY_TOKEN: `${TAG}-verify`,
  LEADGEN_ENCRYPTION_KEY: `${TAG}-leadgen-encryption-key-at-least-32-chars`,
} as const;
const saved: Record<string, string | undefined> = {};
let a: TestOrg;

/** The recorded payload, sent to this test's WhatsApp Business account. */
function forAccount(payload: unknown, accountId = WABA): unknown {
  const copy = JSON.parse(JSON.stringify(payload)) as { entry: { id: string }[] };
  for (const e of copy.entry) e.id = accountId;
  return copy;
}

/** POST the payload to the WhatsApp address, signed with the Meta app secret. */
async function deliver(payload: unknown, accountId = WABA) {
  const body = JSON.stringify(forAccount(payload, accountId));
  const res = await hookPost(
    new Request("http://app.test/api/v1/webhooks/leads/whatsapp", {
      method: "POST",
      body,
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": `10.1.${Math.floor(Math.random() * 250)}.7`,
        "x-hub-signature-256": `sha256=${createHmac("sha256", META_SECRET).update(body, "utf8").digest("hex")}`,
      },
    }),
    { params: Promise.resolve({ source: "whatsapp" }) },
  );
  return { status: res.status, body: (await res.json()) as { data?: Record<string, number> } };
}

const MWILA = "+260971234567";
const CHANDA = "+260966000111";

beforeAll(async () => {
  for (const [k, v] of Object.entries(ENV)) {
    saved[k] = process.env[k];
    process.env[k] = v;
  }
  a = await createTestOrg(`${TAG}-a`);
  await ensureLeadSources(a.db);
  await a.db.leadSource.updateMany({ where: { key: "whatsapp" }, data: { enabled: true } });
  await a.db.channelConnection.create({ data: { provider: "WHATSAPP", externalAccountId: WABA } });
  // Chanda is already a contact of a customer account.
  const owner = await a.user("owner", "REP");
  const account = await a.db.account.create({
    data: { name: `${TAG} Copperbelt Clinics`, sector: "EDUCATION_HEALTH", ownerId: owner.id },
  });
  await a.db.contact.create({
    data: { accountId: account.id, firstName: "Chanda", lastName: "Phiri", phone: CHANDA },
  });
}, 120_000);

afterAll(async () => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  await a?.remove();
});

const leads = () =>
  a.db.lead.findMany({
    where: { channel: "WHATSAPP" },
    include: { messages: true, identities: true },
  });

describe("WhatsApp messages through the webhook route", () => {
  it("an unknown number creates a WHATSAPP lead with the phone, name, message id and message", async () => {
    const res = await deliver(text);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ fetched: 1, created: 1 });
    const [lead, ...rest] = await leads();
    expect(rest).toEqual([]);
    expect(lead).toMatchObject({
      channel: "WHATSAPP",
      sourceKey: "whatsapp",
      status: "NEW",
      contactName: "Mwila Banda",
      phone: MWILA,
      email: "mwila@kitwe-mills.co.zm",
      channelRef: "wamid.HBgMMjYwOTcxMjM0NTY3FQIAEhgUM0VCMDRGQjI1MDhBQjNFNzY0MjMA",
    });
    expect(lead!.messages.map((m) => [m.direction, m.channel, m.externalId])).toEqual([
      ["IN", "WHATSAPP", lead!.channelRef],
    ]);
    expect(lead!.identities).toContainEqual(
      expect.objectContaining({ kind: "WHATSAPP", value: MWILA }),
    );
  });

  it("a later message joins the open lead; a known contact's goes on their account", async () => {
    const res = await deliver(media);
    expect(res.status).toBe(200);
    // Mwila's photo joins his lead; Chanda's document and voice note are logged on his account.
    expect(res.body.data).toMatchObject({ fetched: 3, created: 0 });
    const [lead, ...rest] = await leads();
    expect(rest).toEqual([]);
    expect(lead!.messages.map((m) => m.body).sort()).toEqual([
      "Hello, we need fibre for our office in Kitwe. What is the price? You can email me on Mwila@kitwe-mills.co.zm",
      "[Photo] This is the building, three floors",
    ]);
    const events = await a.db.engagementEvent.findMany({ where: { contact: { phone: CHANDA } } });
    expect(events.map((e) => e.body).sort()).toEqual([
      "[Document] site-survey-request.pdf",
      "[Voice note]",
    ]);
  });

  it("a retry of either delivery adds nothing", async () => {
    const before = await leads();
    const notes = before[0]!.notes;
    // Nothing is created. The text's retry is a duplicate of the lead's own message; in the media
    // retry the photo is a duplicate of the message on Mwila's lead, and Chanda's two items match
    // their existing engagement events (EXISTING_CONTACT, counted as merged), adding no event:
    // the counts below prove nothing was added.
    for (const [payload, merged] of [
      [text, 0],
      [media, 2],
    ] as const) {
      const res = await deliver(payload);
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ created: 0, merged });
    }
    const after = await leads();
    expect(after).toHaveLength(1);
    expect(after[0]!.messages).toHaveLength(2);
    expect(after[0]!.notes).toBe(notes);
    expect(await a.db.engagementEvent.count({ where: { contact: { phone: CHANDA } } })).toBe(2);
  });

  it("status callbacks create no lead and no message", async () => {
    const messages = await a.db.leadMessage.count();
    const res = await deliver(status);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ fetched: 0, created: 0 });
    expect(await leads()).toHaveLength(1);
    expect(await a.db.leadMessage.count()).toBe(messages);
  });

  it("an account no organisation connected is refused and writes nothing", async () => {
    const res = await deliver(text, `${TAG}-unknown-waba`);
    expect(res.status).toBe(401);
    expect(await leads()).toHaveLength(1);
  });
});
