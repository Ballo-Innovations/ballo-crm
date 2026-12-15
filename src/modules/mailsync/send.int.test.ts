import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import type { RegistryConfig } from "@/modules/integrations/registry";
import type { HttpClient } from "@/modules/integrations/types";
import { sendMessage } from "@/modules/messages/mutations";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import type { MailboxConnector, OutgoingMail } from "./connector";
import { getSendingDomains, type TxtResolver } from "./dns";
import {
  completeMailboxConnect,
  saveMailboxOptions,
  startMailboxConnect,
  syncMailbox,
  type MailboxConfig,
  type MailboxDeps,
} from "./mutations";
import { getMailboxView } from "./queries";
import { mailboxSendWait, sendUserEmail, type SendDeps } from "./send";
import { SEND_LIMITS } from "./sending";
import type { MailItem } from "./service";

// E14-10 against a real database, with a made-up mailbox and a made-up shared sender (no live
// call): a user's email goes out from their own mailbox once they turn that on, and through
// the shared sender otherwise; the reply lands on the same contact's thread; sends are limited
// per hour and a sequence waits; a hard bounce marks the address and stops further sends;
// Settings reports SPF, DKIM and DMARC per sending domain; nothing crosses organisations.
const TAG = `sn${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const NOW = new Date("2026-12-14T10:00:00Z");
const BUYER = `buyer@customer-${TAG}.example`;
const GONE = `gone@customer-${TAG}.example`;
const MAILBOX = `rep@sender-${TAG}.example`;

let org: TestOrg;
let other: TestOrg;
let admin: SessionUser;
let rep: SessionUser;
let rep2: SessionUser;
let outsider: SessionUser;
let accountId: string;
let contactId: string;
let goneId: string;
let connectionId: string;

const config: MailboxConfig = {
  settings: {
    mode: "live",
    appEnv: "local",
    google: { clientId: "id", clientSecret: "s" },
    microsoft: {},
  },
  key: "k".repeat(40),
  stateSecret: "s".repeat(40),
  appUrl: "https://crm.test",
};
const registryConfig: RegistryConfig = {
  mode: "mock",
  integrationsUrl: "http://mock.test",
  balloads: { appEnv: "local" },
};

/** The mailbox: records what was sent from it, and serves what the test puts in it. */
function mailbox() {
  const box = {
    sent: [] as OutgoingMail[],
    inbox: [] as MailItem[],
    fail: null as null | number,
  };
  const connector: MailboxConnector = {
    authorizeUrl: (state, redirect) => `${redirect}?code=c&state=${encodeURIComponent(state)}`,
    exchange: async () => ({
      token: { accessToken: "at-secret", refreshToken: "rt-secret", expiresAt: null },
      address: MAILBOX,
      scopes: ["mail"],
    }),
    refresh: async () => ({ accessToken: "at2", refreshToken: null, expiresAt: null }),
    listMail: async () => box.inbox,
    listMeetings: async () => [],
    send: async (_token, mail) => {
      if (box.fail) {
        const { IntegrationError } = await import("@/modules/integrations/service");
        throw new IntegrationError("HTTP", "provider-secret-text", box.fail);
      }
      box.sent.push(mail);
      return { id: `${TAG}-sent-${box.sent.length}@sender.example` };
    },
    revoke: async () => {},
  };
  const deps: MailboxDeps = { config, client: () => connector, now: NOW };
  return { box, deps };
}

/** The shared sender (BalloAds in mock mode): records what went through it. */
function shared() {
  const calls: Record<string, unknown>[] = [];
  const http: HttpClient = async (req) => {
    calls.push((req.body ?? {}) as Record<string, unknown>);
    return { status: 200, body: { messageId: `${TAG}-shared-${calls.length}` } };
  };
  return { calls, http };
}

const box = mailbox();
const sender = shared();
const deps = (): SendDeps => ({ config: registryConfig, http: sender.http, mailbox: box.deps });

beforeAll(async () => {
  org = await createTestOrg(TAG);
  other = await createTestOrg(`${TAG}x`);
  admin = await org.user("admin", "ADMIN", null);
  rep = await org.user("rep", "REP", null);
  rep2 = await org.user("rep2", "REP", null);
  outsider = await other.user("out", "ADMIN", null);
  accountId = (
    await org.db.account.create({
      data: { name: `${TAG} Customer`, sector: "RETAIL", ownerId: rep.id },
      select: { id: true },
    })
  ).id;
  contactId = (
    await org.db.contact.create({
      data: { accountId, firstName: "Bea", lastName: "Buyer", email: BUYER },
      select: { id: true },
    })
  ).id;
  goneId = (
    await org.db.contact.create({
      data: { accountId, firstName: "Gus", lastName: "Gone", email: GONE },
      select: { id: true },
    })
  ).id;
  // The same address on a record in the other organisation.
  const theirs = await other.db.account.create({
    data: { name: `${TAG} Theirs`, sector: "RETAIL", ownerId: outsider.id },
    select: { id: true },
  });
  await other.db.contact.create({
    data: { accountId: theirs.id, firstName: "Gus", lastName: "Gone", email: GONE },
  });
  const { url, nonce } = startMailboxConnect(rep, "google", box.deps);
  const state = new URL(url).searchParams.get("state");
  connectionId = (
    await completeMailboxConnect(rep, { provider: "google", code: "c", state, nonce }, box.deps)
  ).connectionId;
});

afterAll(async () => {
  await org.remove();
  await other.remove();
});

describe("who the email goes out as", () => {
  it("uses the shared sender until the user turns sending from their mailbox on", async () => {
    const res = await sendUserEmail(
      org.id,
      rep.id,
      { to: BUYER, subject: "One", text: "Hi" },
      deps(),
    );
    expect(res.ok).toBe(true);
    expect(sender.calls).toHaveLength(1);
    expect(box.box.sent).toHaveLength(0);
  });

  it("goes out from the user's own mailbox once it is on, from a thread", async () => {
    await saveMailboxOptions(rep, {
      connectionId,
      syncMail: true,
      syncCalendar: true,
      sendAs: true,
    });
    const out = await sendMessage(
      rep,
      { channel: "email", contactId, subject: "Proposal", body: "Here is the proposal." },
      deps(),
    );
    expect(out.status).toBe("SENT");
    expect(box.box.sent).toEqual([
      { from: MAILBOX, to: BUYER, subject: "Proposal", text: "Here is the proposal." },
    ]);
    expect(sender.calls).toHaveLength(1);
    // Remembered by its Message-ID, with when it went.
    const kept = await org.db.syncedItem.findFirstOrThrow({
      where: { externalId: `${TAG}-sent-1@sender.example` },
    });
    expect(kept).toMatchObject({ connectionId, kind: "EMAIL", eventId: null });
    expect(kept.sentAt).toEqual(NOW);
    const logs = await org.db.integrationLog.findMany({
      where: { adapter: "MAILBOX", direction: "OUT" },
    });
    expect(logs).toHaveLength(1);
    expect(JSON.stringify(logs)).not.toContain("at-secret");
    expect(JSON.stringify(logs)).not.toContain(BUYER);
  });

  it("another user, and mail nobody sends, still use the shared sender", async () => {
    await sendUserEmail(org.id, rep2.id, { to: BUYER, subject: "Two", text: "Hi" }, deps());
    await sendUserEmail(org.id, null, { to: BUYER, subject: "Three", text: "Hi" }, deps());
    expect(sender.calls).toHaveLength(3);
    expect(box.box.sent).toHaveLength(1);
  });

  it("the sent copy is not added again by the sync, and the reply joins the same thread", async () => {
    box.box.inbox = [
      {
        id: `${TAG}-sent-1@sender.example`,
        from: { address: MAILBOX },
        to: [{ address: BUYER }],
        cc: [],
        subject: "Proposal",
        snippet: "Here is the proposal.",
        at: new Date("2026-12-14T09:00:00Z"),
        list: false,
        automated: false,
        private: false,
      },
      {
        id: `${TAG}-reply-1@customer.example`,
        from: { address: BUYER },
        to: [{ address: MAILBOX }],
        cc: [],
        subject: "Re: Proposal",
        snippet: "Thanks, looks good.",
        at: new Date("2026-12-14T09:30:00Z"),
        list: false,
        automated: false,
        private: false,
      },
    ];
    const out = await syncMailbox(org.id, connectionId, box.deps);
    expect(out).toMatchObject({ added: 1, duplicates: 1, error: null });
    const thread = await org.db.engagementEvent.findMany({
      where: { contactId, type: { in: ["EMAIL_IN", "EMAIL_OUT"] } },
      orderBy: { occurredAt: "asc" },
    });
    expect(thread.filter((e) => e.type === "EMAIL_OUT")).toHaveLength(1);
    expect(thread.filter((e) => e.type === "EMAIL_IN").map((e) => e.title)).toEqual([
      "Re: Proposal",
    ]);
    box.box.inbox = [];
  });

  it("a refused send says so in words, marks the mailbox and does not fall back silently", async () => {
    box.box.fail = 401;
    const before = sender.calls.length;
    const res = await sendUserEmail(org.id, rep.id, { to: BUYER, subject: "X", text: "Y" }, deps());
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error.message).toContain("was not sent");
    expect(res.error.message).not.toContain("provider-secret-text");
    expect(sender.calls).toHaveLength(before);
    const row = await org.db.mailboxConnection.findUniqueOrThrow({ where: { id: connectionId } });
    expect(row.status).toBe("ERROR");
    // With the mailbox out of use, the shared sender takes over.
    box.box.fail = null;
    const next = await sendUserEmail(
      org.id,
      rep.id,
      { to: BUYER, subject: "X", text: "Y" },
      deps(),
    );
    expect(next.ok).toBe(true);
    expect(sender.calls).toHaveLength(before + 1);
    await org.db.mailboxConnection.update({
      where: { id: connectionId },
      data: { status: "ACTIVE", lastError: null },
    });
  });
});

describe("limits", () => {
  it("refuses past the hourly limit, tells a sequence when to come back, and shows the count", async () => {
    const limit = SEND_LIMITS.GOOGLE.hour;
    const already = await org.db.syncedItem.count({
      where: { connectionId, sentAt: { not: null } },
    });
    for (let i = 0; i < limit - already; i++) {
      await org.db.syncedItem.create({
        data: {
          connectionId,
          externalId: `${TAG}-filler-${i}`,
          kind: "EMAIL",
          sentAt: new Date(NOW.getTime() - (i + 1) * 30_000),
        },
      });
    }
    const sentBefore = box.box.sent.length;
    const res = await sendUserEmail(
      org.id,
      rep.id,
      { to: BUYER, subject: "Over", text: "Y" },
      deps(),
    );
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error.message).toContain(`${limit} emails from your mailbox in the last hour`);
    expect(box.box.sent).toHaveLength(sentBefore);

    const wait = await mailboxSendWait(org.id, rep.id, NOW);
    expect(wait).not.toBeNull();
    expect(wait!.getTime()).toBeGreaterThan(NOW.getTime());
    expect(wait!.getTime()).toBeLessThanOrEqual(NOW.getTime() + 3_600_000);
    // Someone without a sending mailbox never waits.
    expect(await mailboxSendWait(org.id, rep2.id, NOW)).toBeNull();
    // An hour on, the window has moved and the send goes.
    expect(await mailboxSendWait(org.id, rep.id, new Date(NOW.getTime() + 3_600_001))).toBeNull();

    const view = await getMailboxView(rep, { config, now: NOW });
    expect(view.connections[0]).toMatchObject({ sendAs: true });
    expect(view.connections[0]!.sent).toEqual({
      hour: limit,
      day: limit,
      hourLimit: limit,
      dayLimit: SEND_LIMITS.GOOGLE.day,
    });
    await org.db.syncedItem.deleteMany({ where: { externalId: { startsWith: `${TAG}-filler-` } } });
  });
});

describe("bounces", () => {
  it("a hard bounce marks the address on its record, here only, and stops further sends", async () => {
    box.box.inbox = [
      {
        id: `${TAG}-bounce-1@mail.example`,
        from: { address: "mailer-daemon@googlemail.com" },
        to: [{ address: MAILBOX }],
        cc: [],
        subject: "Delivery Status Notification (Failure)",
        snippet: `Your message wasn't delivered to ${GONE} because the address couldn't be found. 550 5.1.1`,
        at: new Date("2026-12-14T09:45:00Z"),
        list: false,
        automated: true,
        private: false,
      },
    ];
    const out = await syncMailbox(org.id, connectionId, box.deps);
    expect(out).toMatchObject({ added: 0, skipped: 1, error: null });
    box.box.inbox = [];
    const gone = await org.db.contact.findUniqueOrThrow({ where: { id: goneId } });
    expect(gone.emailInvalid).toBe(GONE);
    expect(gone.emailInvalidAt).toEqual(new Date("2026-12-14T09:45:00Z"));
    expect(
      (await org.db.contact.findUniqueOrThrow({ where: { id: contactId } })).emailInvalid,
    ).toBeNull();
    expect(await other.db.contact.count({ where: { emailInvalid: { not: null } } })).toBe(0);

    const sentBefore = box.box.sent.length;
    const sharedBefore = sender.calls.length;
    const res = await sendUserEmail(
      org.id,
      rep.id,
      { to: GONE, subject: "Again", text: "Y" },
      deps(),
    );
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error.message).toContain("undeliverable");
    // Not through the shared sender either, and not for another user.
    const second = await sendUserEmail(
      org.id,
      rep2.id,
      { to: GONE, subject: "Again", text: "Y" },
      deps(),
    );
    expect(second.ok).toBe(false);
    expect(box.box.sent).toHaveLength(sentBefore);
    expect(sender.calls).toHaveLength(sharedBefore);
    const thread = await sendMessage(
      rep,
      { channel: "email", contactId: goneId, subject: "Again", body: "Y" },
      deps(),
    );
    expect(thread.status).toBe("FAILED");
    expect(thread.error).toContain("undeliverable");
  });

  it("a corrected address can be written to again", async () => {
    await org.db.contact.update({
      where: { id: goneId },
      data: { email: `fixed@customer-${TAG}.example` },
    });
    const res = await sendUserEmail(
      org.id,
      rep.id,
      { to: `fixed@customer-${TAG}.example`, subject: "Hello", text: "Y" },
      deps(),
    );
    expect(res.ok).toBe(true);
  });

  it("the other organisation still writes to the same address", async () => {
    const theirs = shared();
    const res = await sendUserEmail(
      other.id,
      outsider.id,
      { to: GONE, subject: "Hello", text: "Y" },
      { config: registryConfig, http: theirs.http },
    );
    expect(res.ok).toBe(true);
    expect(theirs.calls).toHaveLength(1);
  });
});

describe("sender checks", () => {
  const records: Record<string, string[]> = {
    [`sender-${TAG}.example`]: ["v=spf1 include:_spf.google.com ~all"],
    [`_dmarc.sender-${TAG}.example`]: ["v=DMARC1; p=none"],
  };
  const resolver: TxtResolver = async (name) => records[name] ?? [];

  it("reports SPF, DKIM and DMARC for each sending domain, with what to fix", async () => {
    const out = await getSendingDomains(admin, resolver);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      domain: `sender-${TAG}.example`,
      provider: "GOOGLE",
      managed: false,
    });
    expect(out[0]!.spf.state).toBe("ok");
    expect(out[0]!.dkim.state).toBe("missing");
    expect(out[0]!.dkim.fix).toBeTruthy();
    expect(out[0]!.dmarc.state).toBe("warn");
  });

  it("cannot tell when the lookups fail", async () => {
    const out = await getSendingDomains(admin, async () => null);
    expect([out[0]!.spf.state, out[0]!.dkim.state, out[0]!.dmarc.state]).toEqual([
      "unknown",
      "unknown",
      "unknown",
    ]);
  });

  it("is for admins, and each organisation sees only its own domains", async () => {
    await expect(getSendingDomains(rep, resolver)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(await getSendingDomains(outsider, resolver)).toEqual([]);
  });
});
