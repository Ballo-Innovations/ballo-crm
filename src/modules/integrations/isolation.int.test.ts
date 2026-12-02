import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createTestOrg, type TestOrg } from "@/test/tenant";

import { handleInboundEmail } from "./email-inbound/handler";
import { signPayload } from "./email-inbound/service";
import { prismaLogWriter } from "./log";
import { getAdapter, type RegistryConfig } from "./registry";
import { signWebhookBody } from "./service";
import type { HttpClient } from "./types";
import { handleBalloAdsWebhook } from "./webhook";
import { prismaWebhookStore } from "./webhook-store";

// ADR-005: a webhook or adapter call belongs to the organisation its URL or caller names. Two
// organisations hold contacts with the same email and phone and outbound messages with the same
// id; whatever arrives for A is matched, recorded and logged in A alone.
const TAG = `ii${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const SECRET = `${TAG}-secret`;
const NOW = new Date("2026-11-30T10:00:00.000Z");
const EMAIL = `${TAG}.ruth@kafue.example`;
const PHONE = `+26097${String(Date.now()).slice(-7)}`;
const ONLY_B_EMAIL = `${TAG}.onlyb@bravo.example`;
const ONLY_B_PHONE = `+26096${String(Date.now()).slice(-7)}`;
const MESSAGE_ID = `sms_${TAG}`;

type Side = { org: TestOrg; accountId: string; contactId: string; outboundEventId: string };
let a: Side;
let b: Side;

async function seed(tag: string, extra: boolean): Promise<Side> {
  const org = await createTestOrg(tag);
  const owner = await org.user("owner", "MANAGER");
  const account = await org.db.account.create({
    data: { name: `${tag} Kafue Foods`, sector: "RETAIL", ownerId: owner.id },
  });
  const contact = await org.db.contact.create({
    data: {
      accountId: account.id,
      firstName: "Ruth",
      lastName: "Phiri",
      email: EMAIL,
      phone: PHONE,
    },
  });
  if (extra) {
    await org.db.contact.create({
      data: {
        accountId: account.id,
        firstName: "Only",
        lastName: "Bravo",
        email: ONLY_B_EMAIL,
        phone: ONLY_B_PHONE,
      },
    });
  }
  const outbound = await org.db.engagementEvent.create({
    data: {
      accountId: account.id,
      contactId: contact.id,
      type: "SMS",
      title: "SMS sent",
      occurredAt: new Date("2026-11-01T08:00:00.000Z"),
      meta: { messageId: MESSAGE_ID, provider: "balloads", status: "QUEUED" },
    },
  });
  await org.db.integrationLog.create({
    data: {
      adapter: "SMS",
      direction: "OUT",
      status: "OK",
      payload: { op: "send", provider: "balloads", messageId: MESSAGE_ID },
    },
  });
  return { org, accountId: account.id, contactId: contact.id, outboundEventId: outbound.id };
}

/** Everything of an organisation a webhook could write, to compare before and after. */
const snapshot = async ({ org }: Side) => ({
  events: await org.db.engagementEvent.findMany({ orderBy: { id: "asc" } }),
  logs: await org.db.integrationLog.findMany({ orderBy: { id: "asc" } }),
  leads: await org.db.lead.findMany({ orderBy: { id: "asc" } }),
  accounts: await org.db.account.findMany({ orderBy: { id: "asc" } }),
  audits: await org.db.auditLog.count(),
});

function email(side: Side | null, body: Record<string, unknown>) {
  const rawBody = JSON.stringify(body);
  return handleInboundEmail({
    organisationId: side ? side.org.id : null,
    rawBody,
    signature: signPayload(SECRET, rawBody),
    secret: SECRET,
    now: NOW,
  });
}

function balloads(side: Side, body: unknown) {
  const rawBody = JSON.stringify(body);
  return handleBalloAdsWebhook(
    { rawBody, signature: `sha256=${signWebhookBody(rawBody, SECRET)}` },
    {
      secret: SECRET,
      store: prismaWebhookStore(side.org.id),
      log: prismaLogWriter(side.org.id),
    },
  );
}

beforeAll(async () => {
  a = await seed(`${TAG}-a`, false);
  b = await seed(`${TAG}-b`, true);
});

afterAll(async () => {
  await b.org.remove();
  await a.org.remove();
});

describe("inbound email across organisations", () => {
  it("a correctly signed email that names no organisation is answered 401 and writes nothing", async () => {
    const before = [await snapshot(a), await snapshot(b)];
    const res = await email(null, { from: EMAIL, subject: "Hi", text: "Hello" });
    expect(res.status).toBe(401);
    expect([await snapshot(a), await snapshot(b)]).toEqual(before);
  });

  it("an email for A lands on A's contact only, though B has a contact with the same address", async () => {
    const before = await snapshot(b);
    const res = await email(a, {
      from: EMAIL,
      subject: "Re: proposal",
      text: `${TAG} for alpha`,
      messageId: `<${TAG}-1@mail>`,
    });
    expect(res.status).toBe(201);
    const made = await a.org.db.engagementEvent.findMany({ where: { type: "EMAIL_IN" } });
    expect(made).toHaveLength(1);
    expect(made[0]).toMatchObject({ accountId: a.accountId, contactId: a.contactId });
    expect(res.body).toEqual({ data: { status: "created", eventIds: [made[0]!.id] } });
    expect(await snapshot(b)).toEqual(before);
  });

  it("the same message id is new to B: A having seen it does not make it a duplicate there", async () => {
    const res = await email(b, {
      from: EMAIL,
      subject: "Re: proposal",
      text: `${TAG} for bravo`,
      messageId: `<${TAG}-1@mail>`,
    });
    expect(res.status).toBe(201);
    const inB = await b.org.db.engagementEvent.findMany({ where: { type: "EMAIL_IN" } });
    expect(inB).toHaveLength(1);
    expect(inB[0]).toMatchObject({ accountId: b.accountId, contactId: b.contactId });
    expect(await a.org.db.engagementEvent.count({ where: { type: "EMAIL_IN" } })).toBe(1);
  });

  it("a sender who is a contact of B only is an unknown sender for A, and becomes A's lead", async () => {
    const before = await snapshot(b);
    const res = await email(a, {
      from: ONLY_B_EMAIL,
      subject: "Hello",
      text: "Quote please",
      messageId: `${TAG}-onlyb`,
    });
    expect(res.status).toBe(202);
    expect(res.body).toMatchObject({ data: { status: "lead", outcome: "CREATED" } });
    expect(await a.org.db.lead.count({ where: { email: ONLY_B_EMAIL } })).toBe(1);
    expect(await snapshot(b)).toEqual(before);
  });
});

describe("BalloAds webhook across organisations", () => {
  it("a delivery receipt for A updates A's message only, though B sent one with the same id", async () => {
    const before = await snapshot(b);
    const res = await balloads(a, {
      event: "sms.status",
      id: MESSAGE_ID,
      status: "SENT",
      recipients: [PHONE],
      occurredAt: "2026-11-30T08:00:00.000Z",
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ data: { updated: 2 } });
    const mine = await a.org.db.engagementEvent.findUniqueOrThrow({
      where: { id: a.outboundEventId },
    });
    expect(mine.meta).toMatchObject({ status: "SENT" });
    expect(await snapshot(b)).toEqual(before);
    const theirs = before.events.find((e) => e.id === b.outboundEventId)!;
    expect(theirs.meta).toMatchObject({ status: "QUEUED" });
  });

  it("an SMS reply for A matches A's contact only, though B has a contact with the same phone", async () => {
    const before = await snapshot(b);
    const reply = {
      event: "sms.reply",
      id: `${TAG}-evt1`,
      from: PHONE,
      message: `${TAG} yes please`,
    };
    const res = await balloads(a, reply);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      data: { matched: true, accountId: a.accountId, contactId: a.contactId },
    });
    expect(await a.org.db.engagementEvent.count({ where: { body: `${TAG} yes please` } })).toBe(1);
    expect(await snapshot(b)).toEqual(before);

    // The same provider event id is new to B: it is recorded there, on B's own contact.
    const inB = await balloads(b, reply);
    expect(inB.body).toMatchObject({
      data: { matched: true, accountId: b.accountId, contactId: b.contactId },
    });
    expect(await a.org.db.engagementEvent.count({ where: { body: `${TAG} yes please` } })).toBe(1);
  });

  it("an email reply for A matches A's contact only", async () => {
    const before = await snapshot(b);
    const res = await balloads(a, {
      event: "email.reply",
      from: EMAIL.toUpperCase(),
      subject: "Re: proposal",
      message: `${TAG} email body`,
    });
    expect(res.body).toMatchObject({
      data: { matched: true, accountId: a.accountId, contactId: a.contactId },
    });
    expect(await snapshot(b)).toEqual(before);
  });

  it("replies from B's own contact, sent to A, match nobody and become A's leads", async () => {
    const before = await snapshot(b);
    const sms = await balloads(a, {
      event: "sms.reply",
      id: `${TAG}-evt2`,
      from: ONLY_B_PHONE,
      message: `${TAG} from bravo's contact`,
    });
    expect(sms.body).toMatchObject({ data: { matched: false, engagementEventId: null } });
    const mail = await balloads(a, {
      event: "email.reply",
      id: `${TAG}-evt3`,
      from: `${TAG}.second@bravo.example`,
      message: `${TAG} unknown to both`,
    });
    expect(mail.body).toMatchObject({ data: { matched: false, lead: { outcome: "CREATED" } } });
    expect(await a.org.db.lead.count({ where: { phone: ONLY_B_PHONE } })).toBe(1);
    expect(await snapshot(b)).toEqual(before);
  });
});

describe("adapter calls across organisations", () => {
  const config: RegistryConfig = {
    mode: "mock",
    integrationsUrl: "http://mock-integrations:4100",
    balloads: { appEnv: "local" },
  };

  it("the IntegrationLog row of a call made for A is in A and cannot be read from B", async () => {
    const before = await snapshot(b);
    const http: HttpClient = async () => ({ status: 200, body: { callId: `${TAG}-call` } });
    const res = await getAdapter("telephony", { config, http, organisationId: a.org.id }).call(
      "+260971234567",
      TAG,
    );
    expect(res.ok).toBe(true);
    const id = res.logId as string;
    expect(await a.org.db.integrationLog.findUnique({ where: { id } })).toMatchObject({
      adapter: "TELEPHONY",
      direction: "OUT",
      status: "OK",
    });
    expect(await b.org.db.integrationLog.findUnique({ where: { id } })).toBeNull();
    expect(await snapshot(b)).toEqual(before);
  });

  it("a call that names no organisation is refused rather than logged somewhere", () => {
    const http: HttpClient = async () => ({ status: 200, body: {} });
    expect(() => getAdapter("telephony", { config, http })).toThrow();
  });
});

// A delivery receipt carries no organisation: the provider only knows the message. The message
// itself says whose it is (ADR-005), so a receipt is routed to the organisation that sent it.
describe("organisationIdForMessage", () => {
  it("finds the organisation whose outbound message it is, and nothing for an unknown one", async () => {
    const { organisationIdForMessage } = await import("./webhook-store");
    const { createTestOrg } = await import("@/test/tenant");
    const tag = `msg${Date.now().toString(36)}`;
    const one = await createTestOrg(`${tag}a`);
    const two = await createTestOrg(`${tag}b`);
    try {
      const owner = await one.user("owner", "REP");
      const account = await one.db.account.create({
        data: { name: `${tag} Sender`, sector: "RETAIL", ownerId: owner.id },
      });
      await one.db.engagementEvent.create({
        data: {
          accountId: account.id,
          type: "SMS",
          title: "SMS out",
          meta: { messageId: `${tag}-event` },
        },
      });
      await two.db.integrationLog.create({
        data: {
          adapter: "SMS",
          direction: "OUT",
          status: "OK",
          payload: { messageId: `${tag}-log` },
        },
      });
      expect(await organisationIdForMessage(`${tag}-event`)).toBe(one.id);
      expect(await organisationIdForMessage(`${tag}-log`)).toBe(two.id);
      expect(await organisationIdForMessage(`${tag}-nobody`)).toBeNull();
    } finally {
      await one.remove();
      await two.remove();
    }
  }, 120_000);
});
