import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { RbacUser } from "@/lib/rbac";
import { listTimeline } from "@/modules/accounts/queries";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { handleInboundEmail } from "./handler";
import { signPayload } from "./service";

// E9-03 against a real database: its own user, account and contact under a unique tag.
const TAG = `em${Date.now().toString(36)}`;
const SECRET = "int-test-secret";
const NOW = new Date("2026-11-30T10:00:00.000Z");
const SENDER = `${TAG}.ruth@kafue.example`;
let org: TestOrg;
let admin: RbacUser;
let accountId = "";

const counts = async () => ({
  events: await org.db.engagementEvent.count({ where: { accountId } }),
  logs: await org.db.integrationLog.count(),
});

function send(body: Record<string, unknown>, signature?: string | null) {
  const rawBody = JSON.stringify(body);
  return handleInboundEmail({
    organisationId: org.id,
    rawBody,
    signature: signature === undefined ? signPayload(SECRET, rawBody) : signature,
    secret: SECRET,
    now: NOW,
  });
}

async function lastLog() {
  return org.db.integrationLog.findFirstOrThrow({
    where: { adapter: "EMAIL", direction: "IN" },
    orderBy: [{ at: "desc" }, { id: "desc" }],
  });
}

beforeAll(async () => {
  org = await createTestOrg(TAG);
  admin = { id: "admin", organisationId: org.id, role: "ADMIN", teamId: null };
  const u = await org.user("o", "REP");
  const a = await org.db.account.create({
    data: { name: `${TAG} Kafue Valley Foods`, sector: "RETAIL", ownerId: u.id },
  });
  accountId = a.id;
  await org.db.contact.create({
    data: { accountId, firstName: "Ruth", lastName: "Phiri", email: SENDER.toUpperCase() },
  });
});

afterAll(async () => {
  await org.remove();
});

describe("POST /api/v1/webhooks/email/inbound", () => {
  it("rejects a missing signature with 401 and writes nothing", async () => {
    const before = await counts();
    const res = await send({ from: SENDER, subject: "Hi" }, null);
    expect(res.status).toBe(401);
    expect(await counts()).toEqual(before);
  });

  it("rejects a bad signature with 401 and writes nothing", async () => {
    const before = await counts();
    const res = await send({ from: SENDER, subject: "Hi" }, signPayload("wrong", "{}"));
    expect(res.status).toBe(401);
    expect(await counts()).toEqual(before);
  });

  it("creates an EMAIL_IN event on the sender's account, on the timeline (TC-74)", async () => {
    const res = await send({
      from: `Ruth Phiri <${SENDER}>`,
      subject: "Re: DRaaS proposal",
      text: "Yes, let's meet on Thursday.",
      messageId: `<${TAG}-1@mail>`,
    });
    expect(res.status).toBe(201);

    const t = await listTimeline(admin, accountId, { types: [], limit: 20 });
    expect(t!.events).toHaveLength(1);
    expect(t!.events[0]).toMatchObject({
      type: "EMAIL_IN",
      title: "Re: DRaaS proposal",
      body: "Yes, let's meet on Thursday.",
      contact: "Ruth Phiri",
      points: 3,
    });
    expect((await lastLog()).status).toBe("PROCESSED");
  });

  it("recomputes the account engagement score (Email replied 3)", async () => {
    const account = await org.db.account.findUniqueOrThrow({ where: { id: accountId } });
    expect(account.engagementScore).toBe(3);
  });

  it("logs a retried message once", async () => {
    const res = await send({
      from: SENDER,
      subject: "Re: DRaaS proposal",
      messageId: `<${TAG}-1@mail>`,
    });
    expect(res.status).toBe(200);
    expect(await org.db.engagementEvent.count({ where: { accountId } })).toBe(1);
    expect((await lastLog()).status).toBe("DUPLICATE");
  });

  it("logs an unknown sender but creates no event", async () => {
    const before = await org.db.engagementEvent.count();
    const res = await send({ from: `${TAG}.stranger@nowhere.example`, subject: "Hello" });
    expect(res.status).toBe(202);
    expect(await org.db.engagementEvent.count()).toBe(before);
    const log = await lastLog();
    expect(log.status).toBe("UNKNOWN_SENDER");
    expect(log.payload).toMatchObject({ from: `${TAG}.stranger@nowhere.example` });
  });

  it("logs a signed but malformed body as rejected", async () => {
    const res = await send({ from: `${TAG} no address`, subject: "x" });
    expect(res.status).toBe(400);
    expect((await lastLog()).status).toBe("REJECTED");
  });
});

// E9-09: an email from someone who is not a contact becomes a lead instead of being dropped.
describe("unknown senders become leads (E9-09)", () => {
  it("creates an EMAIL lead from an unknown sender, with name, company and message", async () => {
    const from = `${TAG}.grace@mwanza-hardware.example`;
    const res = await send({
      from: `Grace Mwanza <${from}>`,
      subject: "Internet for our shops",
      text: "We have four shops in Lusaka. Call 0977 555 999.",
      messageId: `${TAG}-lead-1`,
    });

    expect(res.status).toBe(202);
    expect(res.body).toMatchObject({ data: { status: "lead", outcome: "CREATED" } });
    const lead = await org.db.lead.findFirstOrThrow({ where: { email: from } });
    expect(lead).toMatchObject({
      channel: "EMAIL",
      channelRef: `${TAG}-lead-1`,
      contactName: "Grace Mwanza",
      company: "Mwanza Hardware",
      phone: "+260977555999",
      status: "NEW",
    });
    expect(lead.notes).toContain("Internet for our shops");
    expect(lead.notes).toContain("four shops in Lusaka");
    const log = await lastLog();
    expect(log.status).toBe("UNKNOWN_SENDER");
    expect(log.payload).toMatchObject({ leadId: lead.id, outcome: "CREATED" });
  });

  it("does not make a second lead when the same message is sent again", async () => {
    const from = `${TAG}.retry@lusaka-retry.example`;
    const body = { from, subject: "Hello", text: "Quote please", messageId: `${TAG}-lead-2` };
    await send(body);
    const res = await send(body);
    expect(res.body).toMatchObject({ data: { status: "lead", outcome: "DUPLICATE" } });
    expect(await org.db.lead.count({ where: { email: from } })).toBe(1);
  });
});
