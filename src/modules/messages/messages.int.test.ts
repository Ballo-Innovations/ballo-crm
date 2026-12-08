import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db as platformDb } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { prismaLogWriter } from "@/modules/integrations/log";
import type { RegistryConfig } from "@/modules/integrations/registry";
import { signWebhookBody } from "@/modules/integrations/service";
import type { HttpClient, HttpRequest } from "@/modules/integrations/types";
import { handleBalloAdsWebhook } from "@/modules/integrations/webhook";
import { prismaWebhookStore } from "@/modules/integrations/webhook-store";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { addMessageContact, markConversationRead, retryMessage, sendMessage } from "./mutations";
import {
  countUnreadConversations,
  getThread,
  listConversations,
  searchAccountOptions,
  searchMessageContacts,
  searchMessageLeads,
} from "./queries";

// E9-10 against a real database. The HTTP side of the adapters is faked (no service needed); the
// IntegrationLog writer, audit, engagement events and the webhook store are real.
const TAG = `ms${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const PHONE = `+26097${Math.floor(1_000_000 + Math.random() * 8_999_999)}`;
const SECRET = "test-secret";
let org: TestOrg;
let other: TestOrg;
let rep: SessionUser;
let otherRep: SessionUser;
let manager: SessionUser;
let readonly: SessionUser;
let outsider: SessionUser;
let accountId: string;
let contactId: string;
let noPhoneId: string;
let otherAccountContactId: string;

const config: RegistryConfig = {
  mode: "mock",
  integrationsUrl: "http://mock.test",
  balloads: { appEnv: "local" },
};

/** A fake mock-integrations service that records what it was sent. */
function fakeService(opts: { fail?: boolean; refuse?: boolean } = {}) {
  const calls: HttpRequest[] = [];
  let n = 0;
  const http: HttpClient = async (req) => {
    calls.push(req);
    n += 1;
    if (opts.fail) return { status: 503, body: { detail: "Messaging is down." } };
    const path = new URL(req.url).pathname;
    const id = `${TAG}-${path.replace(/\W/g, "")}-${n}`;
    if (path === "/sms") {
      return { status: 200, body: { id, status: opts.refuse ? "FAILED" : "QUEUED" } };
    }
    if (path === "/whatsapp/send") return { status: 200, body: { id, status: "QUEUED" } };
    if (path === "/email/send") return { status: 200, body: { messageId: id } };
    return { status: 404, body: { detail: "Not found" } };
  };
  return { http, calls };
}

async function caught(p: Promise<unknown>): Promise<AppError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof AppError) return e;
    throw e;
  }
  throw new Error("expected an AppError");
}

async function webhook(body: Record<string, unknown>) {
  const rawBody = JSON.stringify(body);
  return handleBalloAdsWebhook(
    { rawBody, signature: `sha256=${signWebhookBody(rawBody, SECRET)}` },
    { secret: SECRET, store: prismaWebhookStore(org.id), log: prismaLogWriter(org.id) },
  );
}

beforeAll(async () => {
  org = await createTestOrg(TAG);
  other = await createTestOrg(`${TAG}x`);
  rep = await org.user("rep", "REP");
  otherRep = await org.user("rep2", "REP");
  manager = await org.user("mgr", "MANAGER");
  readonly = await org.user("ro", "READONLY");
  outsider = await other.user("rep", "REP");
  accountId = (
    await org.db.account.create({
      data: { name: `${TAG} Kafue Foods`, sector: "RETAIL", ownerId: rep.id },
    })
  ).id;
  contactId = (
    await org.db.contact.create({
      data: {
        accountId,
        firstName: "Mutale",
        lastName: "Phiri",
        phone: PHONE,
        email: `${TAG}@kafue.test`,
      },
    })
  ).id;
  noPhoneId = (
    await org.db.contact.create({
      data: { accountId, firstName: "Email", lastName: "Only", email: `${TAG}-e@kafue.test` },
    })
  ).id;
  const otherAccount = await org.db.account.create({
    data: { name: `${TAG} Lusaka Mills`, sector: "ENERGY", ownerId: otherRep.id },
  });
  otherAccountContactId = (
    await org.db.contact.create({
      data: {
        accountId: otherAccount.id,
        firstName: "Not",
        lastName: "Mine",
        phone: "+260955000111",
      },
    })
  ).id;
});

afterAll(async () => {
  await org.remove();
  await other.remove();
});

describe("E9-10 sending", () => {
  it("sends a WhatsApp with a title and stores it on the thread and the timeline", async () => {
    const { http, calls } = fakeService();
    const r = await sendMessage(
      rep,
      { channel: "whatsapp", contactId, title: "Fibre upgrade", body: "Shall we book the survey?" },
      { config, http },
    );
    expect(r).toMatchObject({ status: "QUEUED", error: null });
    expect(calls[0]?.body).toEqual({
      message: "Shall we book the survey?",
      subject: "Fibre upgrade",
      recipients: [PHONE.slice(1)],
    });
    const ev = await org.db.engagementEvent.findUniqueOrThrow({ where: { id: r.eventId } });
    expect(ev).toMatchObject({
      type: "WHATSAPP",
      accountId,
      contactId,
      createdById: rep.id,
      body: "Shall we book the survey?",
    });
    expect(ev.meta).toMatchObject({ direction: "OUT", status: "QUEUED", title: "Fibre upgrade" });
    const audit = await org.db.auditLog.findFirst({
      where: { entity: "EngagementEvent", entityId: r.eventId, action: "CREATE" },
    });
    expect(audit?.actorId).toBe(rep.id);
    const log = await org.db.integrationLog.findFirstOrThrow({
      where: { id: (ev.meta as { integrationLogId: string }).integrationLogId },
    });
    expect(log).toMatchObject({ adapter: "WHATSAPP", status: "OK" });

    const thread = await getThread(rep, contactId);
    expect(thread?.messages.at(-1)).toMatchObject({
      channel: "whatsapp",
      direction: "out",
      subject: "Fibre upgrade",
      status: "QUEUED",
    });
    expect(thread?.defaultChannel).toBe("whatsapp");
  });

  it("sends an email with a subject and an SMS", async () => {
    const { http, calls } = fakeService();
    const email = await sendMessage(
      rep,
      { channel: "email", contactId, subject: "Your quote", body: "Attached is the quote." },
      { config, http },
    );
    expect(calls[0]?.body).toMatchObject({ subject: "Your quote" });
    expect(
      (await org.db.engagementEvent.findUniqueOrThrow({ where: { id: email.eventId } })).type,
    ).toBe("EMAIL_OUT");
    const sms = await sendMessage(
      rep,
      { channel: "sms", contactId, body: "See you at 10." },
      { config, http },
    );
    expect(sms.status).toBe("QUEUED");
    expect(
      (await org.db.engagementEvent.findUniqueOrThrow({ where: { id: sms.eventId } })).type,
    ).toBe("SMS");
  });

  it("a delivery receipt marks the WhatsApp message Sent", async () => {
    const { http } = fakeService();
    const r = await sendMessage(
      rep,
      { channel: "whatsapp", contactId, title: "Hello", body: "Receipt test" },
      { config, http },
    );
    const ev = await org.db.engagementEvent.findUniqueOrThrow({ where: { id: r.eventId } });
    const messageId = (ev.meta as { messageId: string }).messageId;
    const res = await webhook({ event: "whatsapp.status", id: messageId, status: "SENT" });
    expect(res.status).toBe(200);
    const thread = await getThread(rep, contactId);
    expect(thread?.messages.find((m) => m.id === r.eventId)?.status).toBe("SENT");
  });

  it("a send the service fails is stored as Failed with the reason, and Retry sends it again", async () => {
    const down = fakeService({ fail: true });
    const r = await sendMessage(
      rep,
      { channel: "sms", contactId, body: "Retry me" },
      { config, http: down.http },
    );
    expect(r.status).toBe("FAILED");
    expect(r.error).toBeTruthy();
    const failed = (await getThread(rep, contactId))?.messages.find((m) => m.id === r.eventId);
    expect(failed).toMatchObject({ status: "FAILED", body: "Retry me" });
    expect(failed?.error).toBeTruthy();

    const up = fakeService();
    const again = await retryMessage(rep, { eventId: r.eventId }, { config, http: up.http });
    expect(again).toMatchObject({ eventId: r.eventId, status: "QUEUED", error: null });
    expect(up.calls[0]?.body).toMatchObject({ message: "Retry me" });
    const ev = await org.db.engagementEvent.findUniqueOrThrow({ where: { id: r.eventId } });
    expect(ev.meta).toMatchObject({ status: "QUEUED" });
    expect(ev.meta).not.toHaveProperty("error");
    expect(
      await org.db.auditLog.count({
        where: { entity: "EngagementEvent", entityId: r.eventId, action: "UPDATE" },
      }),
    ).toBe(1);
    // A message that did not fail cannot be retried.
    expect(
      (await caught(retryMessage(rep, { eventId: r.eventId }, { config, http: up.http }))).code,
    ).toBe("CONFLICT");
  });

  it("a send the provider refuses is stored as Failed", async () => {
    const { http } = fakeService({ refuse: true });
    const r = await sendMessage(
      rep,
      { channel: "sms", contactId, body: "Refused" },
      { config, http },
    );
    expect(r.status).toBe("FAILED");
    expect(r.error).toBeTruthy();
  });

  it("refuses a channel the contact cannot receive, empty input, and a missing subject or title", async () => {
    const { http, calls } = fakeService();
    expect(
      (
        await caught(
          sendMessage(rep, { channel: "sms", contactId: noPhoneId, body: "Hi" }, { config, http }),
        )
      ).code,
    ).toBe("VALIDATION");
    expect(
      (await caught(sendMessage(rep, { channel: "sms", contactId, body: "   " }, { config, http })))
        .code,
    ).toBe("VALIDATION");
    expect(
      (
        await caught(
          sendMessage(rep, { channel: "email", contactId, body: "No subject" }, { config, http }),
        )
      ).code,
    ).toBe("VALIDATION");
    expect(
      (
        await caught(
          sendMessage(rep, { channel: "whatsapp", contactId, body: "No title" }, { config, http }),
        )
      ).code,
    ).toBe("VALIDATION");
    expect(calls).toHaveLength(0);
  });
});

describe("E9-10 replies and unread", () => {
  it("a WhatsApp reply lands in the thread as unread; opening the conversation reads it", async () => {
    const res = await webhook({
      event: "whatsapp.reply",
      id: `${TAG}-in-1`,
      from: PHONE,
      message: "Yes, Thursday works.",
    });
    expect(res.status).toBe(200);
    const thread = await getThread(rep, contactId);
    expect(thread?.messages.at(-1)).toMatchObject({
      channel: "whatsapp",
      direction: "in",
      body: "Yes, Thursday works.",
    });
    const list = await listConversations(rep, { q: "", channel: "all", unread: true });
    expect(list.rows.map((r) => r.contactId)).toContain(contactId);
    expect(await countUnreadConversations(rep)).toBeGreaterThanOrEqual(1);

    expect(await markConversationRead(rep, { contactId })).toBe(1);
    expect(await markConversationRead(rep, { contactId })).toBe(0);
    const after = await listConversations(rep, { q: "", channel: "all", unread: true });
    expect(after.rows.map((r) => r.contactId)).not.toContain(contactId);
    expect(
      await org.db.auditLog.count({
        where: { entity: "Contact", entityId: contactId, action: "UPDATE" },
      }),
    ).toBe(1);
  });

  it("lists one conversation per contact, filtered by search and channel", async () => {
    const all = await listConversations(rep, { q: "", channel: "all", unread: false });
    const row = all.rows.find((r) => r.contactId === contactId);
    expect(row).toMatchObject({ name: "Mutale Phiri", accountName: `${TAG} Kafue Foods` });
    expect(all.rows.filter((r) => r.contactId === contactId)).toHaveLength(1);
    expect(row?.channels).toEqual(expect.arrayContaining(["sms", "email", "whatsapp"]));
    expect(
      (await listConversations(rep, { q: "kafue", channel: "whatsapp", unread: false })).rows.map(
        (r) => r.contactId,
      ),
    ).toContain(contactId);
    expect(
      (await listConversations(rep, { q: "nobody-called-this", channel: "all", unread: false }))
        .rows,
    ).toHaveLength(0);
  });

  it("the picker finds contacts by name or account, with the channels each can receive", async () => {
    const found = await searchMessageContacts(rep, "email only");
    expect(found).toEqual([
      expect.objectContaining({
        id: noPhoneId,
        channels: { sms: false, whatsapp: false, email: true },
      }),
    ]);
  });
});

describe("E9-10 access", () => {
  it("a role that cannot log engagement cannot send", async () => {
    const { http } = fakeService();
    expect(
      (
        await caught(
          sendMessage(readonly, { channel: "sms", contactId, body: "Hi" }, { config, http }),
        )
      ).code,
    ).toBe("FORBIDDEN");
  });

  it("a rep sees and messages only contacts on accounts they may see; a manager sees all", async () => {
    const { http } = fakeService();
    expect(await getThread(rep, otherAccountContactId)).toBeNull();
    expect(
      (
        await caught(
          sendMessage(
            rep,
            { channel: "sms", contactId: otherAccountContactId, body: "Hi" },
            { config, http },
          ),
        )
      ).code,
    ).toBe("NOT_FOUND");
    expect((await searchMessageContacts(rep, "not mine")).map((c) => c.id)).not.toContain(
      otherAccountContactId,
    );
    expect(await getThread(manager, otherAccountContactId)).not.toBeNull();
  });

  it("another organisation sees none of it", async () => {
    const { http } = fakeService();
    expect(await getThread(outsider, contactId)).toBeNull();
    expect(
      (await listConversations(outsider, { q: "", channel: "all", unread: false })).rows,
    ).toHaveLength(0);
    expect(await countUnreadConversations(outsider)).toBe(0);
    expect(
      (
        await caught(
          sendMessage(outsider, { channel: "sms", contactId, body: "Hi" }, { config, http }),
        )
      ).code,
    ).toBe("NOT_FOUND");
  });
});

describe("E9-10 read-only organisation (E12-11)", () => {
  it("sends nothing once the trial has ended", async () => {
    const ro = await createTestOrg(`${TAG}ro`);
    try {
      const roRep = await ro.user("rep", "REP");
      const acc = await ro.db.account.create({
        data: { name: `${TAG} Expired Co`, sector: "RETAIL", ownerId: roRep.id },
      });
      const c = await ro.db.contact.create({
        data: { accountId: acc.id, firstName: "Ruth", lastName: "Zulu", phone: "+260966000333" },
      });
      await platformDb.organisation.update({
        where: { id: ro.id },
        data: { status: "TRIALING", plan: "GROWTH", trialEndsAt: new Date(Date.now() - 1000) },
      });
      const { http, calls } = fakeService();
      const err = await caught(
        sendMessage(roRep, { channel: "sms", contactId: c.id, body: "Hi" }, { config, http }),
      );
      expect(err.code).toBe("FORBIDDEN");
      expect(calls).toHaveLength(0);
    } finally {
      await ro.remove();
    }
  });
});

describe("E9-10 picker: add a contact, find leads", () => {
  it("adds a contact to an account the user may edit, ready to message", async () => {
    const { id } = await addMessageContact(rep, {
      accountId,
      firstName: "Chipo",
      lastName: "Lungu",
      phone: "097 765 4321",
      email: "",
    });
    const thread = await getThread(rep, id);
    expect(thread?.contact).toMatchObject({ name: "Chipo Lungu", phone: "+260977654321" });
    expect(thread?.defaultChannel).toBe("whatsapp");
    expect(
      await org.db.auditLog.count({ where: { entity: "Contact", entityId: id, action: "CREATE" } }),
    ).toBe(1);
  });

  it("needs a phone or an email, a real phone, and an account the user may edit", async () => {
    const base = { accountId, firstName: "No", lastName: "Way" };
    const none = await caught(addMessageContact(rep, base));
    expect(none.code).toBe("VALIDATION");
    const badPhone = await caught(addMessageContact(rep, { ...base, phone: "abc" }));
    expect(badPhone.code).toBe("VALIDATION");
    const notMine = await caught(
      addMessageContact(rep, {
        ...base,
        accountId: (
          await org.db.contact.findUniqueOrThrow({ where: { id: otherAccountContactId } })
        ).accountId,
        phone: "0971112223",
      }),
    );
    expect(["FORBIDDEN", "NOT_FOUND"]).toContain(notMine.code);
    expect((await caught(addMessageContact(readonly, { ...base, phone: "0971112223" }))).code).toBe(
      "FORBIDDEN",
    );
  });

  it("offers reps only their own accounts to add a contact to", async () => {
    const mine = await searchAccountOptions(rep, TAG);
    expect(mine.map((a) => a.id)).toEqual([accountId]);
    expect((await searchAccountOptions(manager, TAG)).length).toBe(2);
    expect(await searchAccountOptions(readonly, TAG)).toEqual([]);
  });

  it("finds worked, unconverted leads the user may see", async () => {
    const lead = (data: {
      contactName: string;
      status?: "NEW" | "SUGGESTED";
      ownerId?: string;
      convertedAccountId?: string;
    }) =>
      org.db.lead.create({
        data: { company: `${TAG} Leadco`, phone: "+260955123456", status: "NEW", ...data },
      });
    const open = await lead({ contactName: "Thandiwe Open", ownerId: rep.id });
    await lead({ contactName: "Thandiwe Suggested", status: "SUGGESTED", ownerId: rep.id });
    await lead({
      contactName: "Thandiwe Converted",
      ownerId: rep.id,
      convertedAccountId: accountId,
    });
    const theirs = await lead({ contactName: "Thandiwe Theirs", ownerId: otherRep.id });

    const forRep = await searchMessageLeads(rep, `thandiwe ${TAG}`);
    expect(forRep).toEqual([
      expect.objectContaining({ id: open.id, hasPhone: true, hasEmail: false, status: "NEW" }),
    ]);
    expect((await searchMessageLeads(manager, "thandiwe")).map((l) => l.id).sort()).toEqual(
      [open.id, theirs.id].sort(),
    );
    expect(await searchMessageLeads(rep, "")).toEqual([]);
    expect(await searchMessageLeads(outsider, "thandiwe")).toEqual([]);
  });
});
