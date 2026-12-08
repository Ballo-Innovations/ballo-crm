import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import type { ConversationDeps } from "@/modules/integrations/conversation";
import type { HttpRequest, HttpResponse } from "@/modules/integrations/types";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { retryLeadMessage, replyToLead } from "./mutations";
import { getLeadConversation } from "./queries";
import { repliedByRep } from "./service";

// E13-47: reps read and reply to a lead's thread through the ConversationAdapter's mocks, on a
// real database. The HTTP client is a fake: no network. `fail` makes the next sends fail.

const TAG = `cvp${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const NOW = new Date();
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000);

let org: TestOrg;
let owner: SessionUser;
let otherRep: SessionUser;
let manager: SessionUser;
let fail = false;
const sent: HttpRequest[] = [];

const http = async (req: HttpRequest): Promise<HttpResponse> => {
  sent.push(req);
  if (fail) return { status: 500, body: { error: { message: "Provider down" } } };
  if (req.url.endsWith("/meta/messages"))
    return { status: 200, body: { message_id: `m_${TAG}_${sent.length}` } };
  if (req.url.endsWith("/email/send"))
    return { status: 200, body: { messageId: `e_${TAG}_${sent.length}` } };
  return { status: 200, body: { id: `s_${TAG}_${sent.length}`, status: "QUEUED" } };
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

async function lead(
  suffix: string,
  data: { channel: "WHATSAPP" | "FACEBOOK" | "SMS"; lastInHours: number },
) {
  const row = await org.db.lead.create({
    data: {
      company: `${TAG} ${suffix}`,
      contactName: "Bwalya Mulenga",
      phone: `+26097${Math.floor(1_000_000 + Math.random() * 8_999_999)}`,
      channel: data.channel,
      status: "NEW",
      ownerId: owner.id,
      identities:
        data.channel === "FACEBOOK"
          ? { create: { kind: "MESSENGER", value: `${TAG}-${suffix}-psid` } }
          : undefined,
    },
  });
  await org.db.leadMessage.create({
    data: {
      leadId: row.id,
      channel: data.channel,
      direction: "IN",
      body: "Hello, do you do fibre?",
      sentAt: hoursAgo(data.lastInHours),
    },
  });
  return row.id;
}

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    if (e instanceof AppError) return e.code;
    throw e;
  }
  return "NO_ERROR";
}

beforeAll(async () => {
  org = await createTestOrg(TAG);
  owner = await org.user("owner", "REP");
  otherRep = await org.user("other", "REP");
  manager = await org.user("mgr", "MANAGER");
}, 120_000);

afterAll(async () => {
  await org?.remove();
});

describe("reading the thread", () => {
  it("shows every channel's messages in time order with the reply channel the person last used", async () => {
    const id = await lead("Thread", { channel: "WHATSAPP", lastInHours: 5 });
    await org.db.leadMessage.create({
      data: {
        leadId: id,
        channel: "SMS",
        direction: "IN",
        body: "Also by SMS",
        sentAt: hoursAgo(1),
      },
    });
    const view = await getLeadConversation(owner, id, NOW);
    expect(view?.messages.map((m) => m.channel)).toEqual(["WHATSAPP", "SMS"]);
    expect(view?.channel).toBe("SMS");
    expect(view?.canReply).toBe(true);
  });
});

describe("replying", () => {
  it("sends in the person's channel, stores an outbound LeadMessage, audits it and stops the bot", async () => {
    const id = await lead("Reply", { channel: "FACEBOOK", lastInHours: 2 });
    const out = await replyToLead(
      owner,
      { leadId: id, body: "Yes we do. Where are you?" },
      deps,
      NOW,
    );
    expect(out.state).toBe("sent");
    const rows = await org.db.leadMessage.findMany({ where: { leadId: id, direction: "OUT" } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ channel: "FACEBOOK", sentById: owner.id, status: "SENT" });
    expect(sent.at(-1)?.url).toMatch(/\/meta\/messages$/);
    expect(
      await org.db.auditLog.count({ where: { entity: "LeadMessage", entityId: out.messageId } }),
    ).toBe(1);
    expect(repliedByRep(rows)).toBe(true);
    const touched = await org.db.lead.findFirst({ where: { id }, select: { firstTouchAt: true } });
    expect(touched?.firstTouchAt).not.toBeNull();
  });

  it("lets a manager reply but not another rep", async () => {
    const id = await lead("Roles", { channel: "SMS", lastInHours: 100 });
    expect((await replyToLead(manager, { leadId: id, body: "Hi" }, deps, NOW)).state).toBe("sent");
    expect(await code(replyToLead(otherRep, { leadId: id, body: "Hi" }, deps, NOW))).not.toBe(
      "NO_ERROR",
    );
  });

  it("stores a failed send as failed, and Retry sends it again as one message", async () => {
    const id = await lead("Retry", { channel: "SMS", lastInHours: 1 });
    fail = true;
    const first = await replyToLead(owner, { leadId: id, body: "Are you there?" }, deps, NOW);
    fail = false;
    expect(first.state).toBe("failed");
    expect((await org.db.leadMessage.findFirst({ where: { id: first.messageId } }))?.status).toBe(
      "FAILED",
    );
    const again = await retryLeadMessage(owner, { messageId: first.messageId }, deps, NOW);
    expect(again.state).toBe("sent");
    const outs = await org.db.leadMessage.findMany({ where: { leadId: id, direction: "OUT" } });
    expect(outs.map((m) => m.status)).toEqual(["QUEUED"]);
    expect(await code(retryLeadMessage(owner, { messageId: again.messageId }, deps, NOW))).toBe(
      "CONFLICT",
    );
  });

  it("outside the WhatsApp window refuses a free reply, explains why and sends only the template", async () => {
    const id = await lead("Window", { channel: "WHATSAPP", lastInHours: 30 });
    const view = await getLeadConversation(owner, id, NOW);
    expect(view?.window).toMatchObject({ open: false });
    expect(await code(replyToLead(owner, { leadId: id, body: "Hi" }, deps, NOW))).toBe("CONFLICT");
    const out = await replyToLead(owner, { leadId: id, template: true }, deps, NOW);
    expect(out.state).toBe("sent");
    const row = await org.db.leadMessage.findFirst({ where: { id: out.messageId } });
    expect(row?.body).toMatch(/^Hello Bwalya, this is /);
  });

  it("outside the Messenger window offers no template and sends nothing", async () => {
    const id = await lead("NoTemplate", { channel: "FACEBOOK", lastInHours: 30 });
    const view = await getLeadConversation(owner, id, NOW);
    expect(view?.window).toMatchObject({ open: false, template: null });
    expect(await code(replyToLead(owner, { leadId: id, template: true }, deps, NOW))).toBe(
      "CONFLICT",
    );
  });

  it("a person on the do-not-contact list cannot be messaged", async () => {
    const id = await lead("Dnc", { channel: "SMS", lastInHours: 1 });
    const row = await org.db.lead.findFirst({ where: { id }, select: { phone: true } });
    await org.db.doNotContact.create({ data: { kind: "PHONE", value: row!.phone! } });
    const view = await getLeadConversation(owner, id, NOW);
    expect(view?.canReply).toBe(false);
    expect(view?.blocked).toMatch(/do-not-contact/);
    const before = sent.length;
    expect(await code(replyToLead(owner, { leadId: id, body: "Hi" }, deps, NOW))).toBe("FORBIDDEN");
    expect(sent.length).toBe(before);
    expect(await org.db.leadMessage.count({ where: { leadId: id, direction: "OUT" } })).toBe(0);
  });
});
