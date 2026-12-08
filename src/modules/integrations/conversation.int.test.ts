import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { getConversationAdapter, type ConversationDeps } from "./conversation";
import type { HttpRequest, HttpResponse } from "./types";

// E13-05: a ConversationAdapter (sendReply to a person on a channel) with a mock for every
// message channel, SMS and email mapped to the BalloAds adapters; it writes outbound LeadMessage
// rows and refuses do-not-contact people. The HTTP client is a fake: no network.

const TAG = `cnv${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;

let a: TestOrg;
let b: TestOrg;
let rep: SessionUser;
let leadId: string;
const sent: HttpRequest[] = [];

const http = async (req: HttpRequest): Promise<HttpResponse> => {
  sent.push(req);
  const url = req.url;
  if (url.endsWith("/meta/messages"))
    return { status: 200, body: { message_id: `m_${sent.length}` } };
  if (url.endsWith("/email/send")) return { status: 200, body: { messageId: `e_${sent.length}` } };
  if (url.endsWith("/sms") || url.endsWith("/whatsapp/send")) {
    return { status: 200, body: { id: `s_${sent.length}`, status: "QUEUED" } };
  }
  return { status: 404, body: {} };
};

const deps: ConversationDeps = {
  http,
  mode: "mock",
  integrationsUrl: "http://mock.invalid",
  registry: {
    http,
    config: { mode: "mock", integrationsUrl: "http://mock.invalid", balloads: { appEnv: "local" } },
  },
};

beforeAll(async () => {
  a = await createTestOrg(`${TAG}-a`);
  b = await createTestOrg(`${TAG}-b`);
  rep = await a.user("rep", "REP");
  const lead = await a.db.lead.create({
    data: {
      company: `${TAG} Ndola Hardware`,
      contactName: "Bwalya Mulenga",
      email: `bwalya@${TAG}.example.zm`,
      phone: "+260971000001",
      channel: "FACEBOOK",
      identities: { create: { kind: "MESSENGER", value: `${TAG}-psid` } },
      // They wrote on WhatsApp just now, so a WhatsApp reply is inside the 24 hour window.
      messages: {
        create: { channel: "WHATSAPP", direction: "IN", body: "Hello", externalId: `${TAG}-wa1` },
      },
    },
  });
  leadId = lead.id;
}, 120_000);

afterAll(async () => {
  await b?.remove();
  await a?.remove();
});

describe("sendReply", () => {
  it("sends on every message channel through its mock and writes an outbound LeadMessage", async () => {
    const adapter = getConversationAdapter(a.id, deps);
    const cases = [
      { channel: "FACEBOOK", to: `${TAG}-psid` },
      { channel: "INSTAGRAM", to: `${TAG}-igsid` },
      { channel: "WHATSAPP", to: "+260971000001" },
      { channel: "SMS", to: "+260971000001" },
      { channel: "EMAIL", to: `bwalya@${TAG}.example.zm` },
    ] as const;
    for (const c of cases) {
      const out = await adapter.sendReply({
        leadId,
        channel: c.channel,
        to: c.to,
        body: `Hello on ${c.channel}`,
        sentById: rep.id,
      });
      expect(out, c.channel).toMatchObject({ ok: true });
    }
    const rows = await a.db.leadMessage.findMany({ where: { leadId, direction: "OUT" } });
    expect(rows.map((r) => `${r.channel}:${r.direction}:${r.sentById}`).sort()).toEqual(
      cases.map((c) => `${c.channel}:OUT:${rep.id}`).sort(),
    );
    expect(rows.every((r) => r.externalId)).toBe(true);
    expect(sent.map((r) => new URL(r.url).pathname)).toEqual([
      "/meta/messages",
      "/meta/messages",
      "/whatsapp/send",
      "/sms",
      "/email/send",
    ]);
    // Every send is on the organisation's integration log.
    expect(await a.db.integrationLog.count({ where: { direction: "OUT" } })).toBeGreaterThanOrEqual(
      5,
    );
  });

  it("refuses a do-not-contact person and writes nothing", async () => {
    await a.db.doNotContact.create({
      data: { kind: "CHANNEL_ID", value: `${TAG}-psid`.toLowerCase() },
    });
    const before = await a.db.leadMessage.count();
    sent.length = 0;
    const out = await getConversationAdapter(a.id, deps).sendReply({
      leadId,
      channel: "SMS",
      to: "+260971000009",
      body: "Hi again",
    });
    expect(out).toMatchObject({ ok: false, code: "DO_NOT_CONTACT" });
    expect(sent).toEqual([]);
    expect(await a.db.leadMessage.count()).toBe(before);
  });

  it("refuses a channel it cannot reply on, a lead of another organisation and an empty message", async () => {
    const adapter = getConversationAdapter(b.id, deps);
    expect(
      await adapter.sendReply({ leadId, channel: "SMS", to: "+260971000001", body: "x" }),
    ).toMatchObject({
      ok: false,
      code: "NOT_FOUND",
    });
    expect(
      await adapter.sendReply({ leadId, channel: "TENDER", to: "x", body: "x" }),
    ).toMatchObject({ ok: false, code: "UNSUPPORTED_CHANNEL" });
    expect(await adapter.sendReply({ leadId, channel: "SMS", to: " ", body: "x" })).toMatchObject({
      ok: false,
      code: "FAILED",
    });
    expect(await b.db.leadMessage.count()).toBe(0);
  });

  it("WhatsApp (E13-10): replies inside the 24 hour window, logs a refusal outside it", async () => {
    const lead = await a.db.lead.create({
      data: {
        company: `${TAG} Kabwe Grain`,
        contactName: "Mutale",
        phone: "+260971000077",
        channel: "WHATSAPP",
        messages: {
          create: {
            channel: "WHATSAPP",
            direction: "IN",
            body: "Price please",
            externalId: `${TAG}-wa2`,
            sentAt: new Date("2026-12-03T09:00:00Z"),
          },
        },
      },
    });
    const at = (iso: string) => getConversationAdapter(a.id, { ...deps, now: () => new Date(iso) });
    const input = {
      leadId: lead.id,
      channel: "WHATSAPP",
      to: "+260971000077",
      body: "Hi",
    } as const;
    sent.length = 0;

    expect(await at("2026-12-04T08:59:00Z").sendReply(input)).toMatchObject({ ok: true });
    expect(sent.map((r) => new URL(r.url).pathname)).toEqual(["/whatsapp/send"]);

    const late = await at("2026-12-04T09:01:00Z").sendReply(input);
    expect(late).toMatchObject({ ok: false, code: "OUTSIDE_WINDOW" });
    expect(sent).toHaveLength(1);
    const out = await a.db.leadMessage.findMany({ where: { leadId: lead.id, direction: "OUT" } });
    expect(out).toHaveLength(1);
    const refusal = await a.db.integrationLog.findFirst({
      where: { adapter: "WHATSAPP", status: "REFUSED" },
    });
    expect(refusal?.payload).toMatchObject({ reason: "OUTSIDE_WINDOW", leadId: lead.id });
    // The other organisation's adapter cannot reply on this lead at all.
    expect(
      await getConversationAdapter(b.id, {
        ...deps,
        now: () => new Date("2026-12-03T10:00:00Z"),
      }).sendReply(input),
    ).toMatchObject({ ok: false, code: "NOT_FOUND" });
  });

  it("Messenger and Instagram (E13-11): a refused send is logged and answered, never thrown", async () => {
    const lead = await a.db.lead.create({
      data: {
        company: `${TAG} Solwezi Lodge`,
        contactName: "Unknown contact",
        channel: "INSTAGRAM",
        identities: { create: { kind: "INSTAGRAM", value: `${TAG}-igsid-2` } },
      },
    });
    const refused = async (): Promise<HttpResponse> => ({
      status: 400,
      body: { error: { message: "Outside of allowed window", code: 10 } },
    });
    for (const channel of ["FACEBOOK", "INSTAGRAM"] as const) {
      const out = await getConversationAdapter(a.id, { ...deps, http: refused }).sendReply({
        leadId: lead.id,
        channel,
        to: `${TAG}-igsid-2`,
        body: "Thanks for your message",
      });
      expect(out, channel).toMatchObject({ ok: false, code: "FAILED" });
    }
    const failed = await a.db.integrationLog.findMany({
      where: { adapter: { in: ["MESSENGER", "INSTAGRAM"] }, status: "FAILED" },
    });
    expect(failed.map((l) => l.adapter).sort()).toEqual(["INSTAGRAM", "MESSENGER"]);
    const rows = await a.db.leadMessage.findMany({ where: { leadId: lead.id } });
    expect(rows.map((r) => [r.direction, r.status])).toEqual([
      ["OUT", "FAILED"],
      ["OUT", "FAILED"],
    ]);
  });

  it("a provider failure is recorded as a FAILED outbound message", async () => {
    const lead = await a.db.lead.create({
      data: {
        company: `${TAG} Mongu Rice`,
        contactName: "Namakau",
        email: `n@${TAG}-2.example.zm`,
        channel: "EMAIL",
      },
    });
    const down = async (): Promise<HttpResponse> => ({ status: 500, body: { detail: "down" } });
    const out = await getConversationAdapter(a.id, {
      ...deps,
      http: down,
      registry: { ...deps.registry, http: down },
    }).sendReply({ leadId: lead.id, channel: "EMAIL", to: `n@${TAG}-2.example.zm`, body: "Hello" });
    expect(out).toMatchObject({ ok: false, code: "FAILED" });
    const rows = await a.db.leadMessage.findMany({ where: { leadId: lead.id } });
    expect(rows.map((r) => [r.direction, r.status])).toEqual([["OUT", "FAILED"]]);
  });
});
