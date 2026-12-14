import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import type { MailboxConnector } from "./connector";
import {
  completeMailboxConnect,
  disconnectMailbox,
  markSyncedPrivate,
  saveMailboxOptions,
  saveSyncFullBody,
  startMailboxConnect,
  syncDueMailboxes,
  syncMailbox,
  syncMine,
  type MailboxConfig,
  type MailboxDeps,
} from "./mutations";
import { getMailboxView } from "./queries";
import type { MailItem, MeetingItem } from "./service";

// E17-05 against a real database, with a made-up mailbox (no live call): mail and meetings
// with a contact or an open lead land on that record once, whoever's mailbox they are read
// from; the skip rules hold; the whole text is kept only when the organisation says so; a user
// can take an item out for good, and disconnect with or without removing what was added;
// synced events move the engagement score; nothing crosses between organisations.
const TAG = `ms${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const NOW = new Date("2026-12-14T10:00:00Z");

let org: TestOrg;
let other: TestOrg;
let admin: SessionUser;
let rep: SessionUser;
let rep2: SessionUser;
let readonly: SessionUser;
let outsider: SessionUser;
let accountId: string;
let contactId: string;
let leadId: string;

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

const BUYER = `buyer@customer-${TAG}.example`;
const LEAD = `lead@prospect-${TAG}.example`;

const mail = (id: string, over: Partial<MailItem> = {}): MailItem => ({
  id: `${TAG}-${id}@mail.example`,
  from: { address: BUYER },
  to: [{ address: "rep@placeholder.example" }],
  cc: [],
  subject: `Subject ${id}`,
  snippet: `Snippet ${id}`,
  body: `Whole text ${id}`,
  at: new Date("2026-12-12T09:00:00Z"),
  list: false,
  automated: false,
  private: false,
  ...over,
});

/** A mailbox with fixed contents. `calls` counts the reads. */
function mailbox(address: string, items: { mail?: MailItem[]; meetings?: MeetingItem[] }) {
  const box = { ...items, calls: 0, revoked: 0, fail: null as null | number, refreshed: 0 };
  const connector: MailboxConnector = {
    authorizeUrl: (state, redirect) => `${redirect}?code=c&state=${encodeURIComponent(state)}`,
    exchange: async () => ({
      token: { accessToken: `at-${address}`, refreshToken: `rt-${address}`, expiresAt: null },
      address,
      scopes: ["mail"],
    }),
    refresh: async () => {
      box.refreshed += 1;
      return { accessToken: `at2-${address}`, refreshToken: null, expiresAt: null };
    },
    listMail: async () => {
      box.calls += 1;
      if (box.fail) {
        const { IntegrationError } = await import("@/modules/integrations/service");
        throw new IntegrationError("HTTP", "secret-provider-text", box.fail);
      }
      return box.mail ?? [];
    },
    listMeetings: async () => box.meetings ?? [],
    send: async () => ({ id: "sent" }),
    revoke: async () => {
      box.revoked += 1;
    },
  };
  const deps: MailboxDeps = { config, client: () => connector, now: NOW };
  return { box, deps };
}

async function connect(user: SessionUser, deps: MailboxDeps) {
  const { url, nonce } = startMailboxConnect(user, "google", deps);
  const state = new URL(url).searchParams.get("state");
  return completeMailboxConnect(user, { provider: "google", code: "c", state, nonce }, deps);
}

const events = (o: TestOrg = org) =>
  o.db.engagementEvent.findMany({ where: { accountId }, orderBy: { occurredAt: "asc" } });

beforeAll(async () => {
  org = await createTestOrg(TAG);
  other = await createTestOrg(`${TAG}x`);
  admin = await org.user("admin", "ADMIN", null);
  rep = await org.user("rep", "REP", null);
  rep2 = await org.user("rep2", "REP", null);
  readonly = await org.user("ro", "READONLY", null);
  outsider = await other.user("out", "ADMIN", null);
  const account = await org.db.account.create({
    data: { name: `${TAG} Customer`, sector: "RETAIL", ownerId: rep.id },
    select: { id: true },
  });
  accountId = account.id;
  contactId = (
    await org.db.contact.create({
      data: { accountId, firstName: "Bea", lastName: "Buyer", email: BUYER.toUpperCase() },
      select: { id: true },
    })
  ).id;
  leadId = (
    await org.db.lead.create({
      data: {
        company: `${TAG} Prospect`,
        contactName: "Lee Lead",
        email: LEAD,
        ownerId: rep.id,
        status: "NEW",
      },
      select: { id: true },
    })
  ).id;
  // The same addresses exist in the other organisation, on its own records.
  const theirs = await other.db.account.create({
    data: { name: `${TAG} Theirs`, sector: "RETAIL", ownerId: outsider.id },
    select: { id: true },
  });
  await other.db.contact.create({
    data: { accountId: theirs.id, firstName: "Bea", lastName: "Buyer", email: BUYER },
  });
});

afterAll(async () => {
  await org.remove();
  await other.remove();
});

describe("connecting", () => {
  it("is refused for a role that cannot log engagement, and for a provider that is not set up", () => {
    const { deps } = mailbox(rep.email, {});
    expect(() => startMailboxConnect(readonly, "google", deps)).toThrow();
    expect(() => startMailboxConnect(rep, "microsoft", deps)).toThrow(/Microsoft/);
    expect(() =>
      startMailboxConnect(rep, "google", { ...deps, config: { ...config, key: undefined } }),
    ).toThrow();
  });

  it("refuses a callback with another browser's nonce or another user's state", async () => {
    const { deps } = mailbox(rep.email, {});
    const { url, nonce } = startMailboxConnect(rep, "google", deps);
    const state = new URL(url).searchParams.get("state");
    await expect(
      completeMailboxConnect(rep, { provider: "google", code: "c", state, nonce: "other" }, deps),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(
      completeMailboxConnect(rep2, { provider: "google", code: "c", state, nonce }, deps),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    expect(await org.db.mailboxConnection.count()).toBe(0);
  });

  it("stores the tokens sealed, audits without them, and syncs at once", async () => {
    const { deps } = mailbox(rep.email, {
      mail: [
        mail("in1"),
        mail("out1", {
          from: { address: rep.email },
          to: [{ address: BUYER }],
          at: new Date("2026-12-12T10:00:00Z"),
        }),
        mail("lead1", { from: { address: LEAD } }),
        mail("news", { list: true }),
        mail("robot", { from: { address: `no-reply@customer-${TAG}.example` } }),
        mail("private", { private: true }),
        mail("internal", { from: { address: rep2.email }, to: [{ address: rep.email }] }),
        mail("stranger", { from: { address: `who@nobody-${TAG}.example` } }),
      ],
      meetings: [
        {
          id: `${TAG}-meet1`,
          title: "Review meeting",
          startsAt: new Date("2026-12-11T09:00:00Z"),
          endsAt: new Date("2026-12-11T09:30:00Z"),
          organizer: { address: rep.email },
          attendees: [{ address: rep.email }, { address: BUYER }],
          private: false,
          cancelled: false,
        },
        {
          id: `${TAG}-future`,
          title: "Next week",
          startsAt: new Date("2026-12-20T09:00:00Z"),
          endsAt: new Date("2026-12-20T09:30:00Z"),
          organizer: { address: rep.email },
          attendees: [{ address: BUYER }],
          private: false,
          cancelled: false,
        },
      ],
    });
    const out = await connect(rep, deps);
    expect(out.address).toBe(rep.email);
    expect(out.sync).toMatchObject({
      read: 10,
      added: 4,
      skipped: 5,
      unmatched: 1,
      duplicates: 0,
      error: null,
    });

    const row = await org.db.mailboxConnection.findFirstOrThrow({ where: { userId: rep.id } });
    expect(row.status).toBe("ACTIVE");
    expect(row.accessTokenEnc).not.toContain(`at-${rep.email}`);
    expect(row.accessTokenEnc.startsWith("v1:")).toBe(true);
    expect(row.syncedTo).toEqual(NOW);
    const audit = await org.db.auditLog.findMany({ where: { entity: "MailboxConnection" } });
    expect(audit).toHaveLength(1);
    expect(JSON.stringify(audit)).not.toContain(`at-${rep.email}`);
    expect(JSON.stringify(audit)).not.toContain(`rt-${rep.email}`);
    const logs = await org.db.integrationLog.findMany({ where: { adapter: "MAILBOX" } });
    expect(logs).toHaveLength(1);
    expect(JSON.stringify(logs)).not.toContain("customer-");
  });

  it("put the mail and the meeting on the contact's account, with a snippet only", async () => {
    const rows = await events();
    expect(rows.map((e) => [e.type, e.title])).toEqual([
      ["MEETING", "Review meeting"],
      ["EMAIL_IN", "Subject in1"],
      ["EMAIL_OUT", "Subject out1"],
    ]);
    expect(rows.every((e) => e.contactId === contactId && e.createdById === rep.id)).toBe(true);
    expect(rows[1]!.body).toBe("Snippet in1");
    expect(rows[1]!.occurredAt).toEqual(new Date("2026-12-12T09:00:00Z"));
    expect(rows[1]!.meta).toMatchObject({ source: "mailbox-sync", kind: "EMAIL", full: false });
    // An inbound email (3) and a meeting (8) count exactly as logged ones do.
    const account = await org.db.account.findUniqueOrThrow({ where: { id: accountId } });
    expect(account.engagementScore).toBe(11);
  });

  it("put the lead's mail on the lead, and left the stranger's alone", async () => {
    const messages = await org.db.leadMessage.findMany({ where: { leadId } });
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({ channel: "EMAIL", direction: "IN" });
    expect(messages[0]!.body).toBe("Subject lead1\n\nSnippet lead1");
    expect(
      await org.db.syncedItem.count({ where: { externalId: `${TAG}-stranger@mail.example` } }),
    ).toBe(0);
  });

  it("left the other organisation's records untouched", async () => {
    expect(await other.db.engagementEvent.count()).toBe(0);
    expect(await other.db.syncedItem.count()).toBe(0);
    expect(await other.db.mailboxConnection.count()).toBe(0);
    expect((await getMailboxView(outsider, { config })).connections).toEqual([]);
  });
});

describe("syncing again", () => {
  it("adds nothing the second time", async () => {
    const mine = await org.db.mailboxConnection.findFirstOrThrow({ where: { userId: rep.id } });
    const { deps } = mailbox(rep.email, {
      mail: [mail("in1"), mail("lead1", { from: { address: LEAD } })],
    });
    const out = await syncMailbox(org.id, mine.id, deps);
    expect(out).toMatchObject({ added: 0, duplicates: 2, error: null });
    expect(await events()).toHaveLength(3);
  });

  it("a colleague's mailbox holding the same mail does not add it again", async () => {
    const { deps } = mailbox(rep2.email, {
      mail: [mail("in1", { to: [{ address: rep.email }, { address: rep2.email }] }), mail("in2")],
    });
    const out = await connect(rep2, deps);
    expect(out.sync).toMatchObject({ added: 1, duplicates: 1 });
    const rows = await events();
    expect(rows.filter((e) => e.title === "Subject in1")).toHaveLength(1);
    expect(rows.find((e) => e.title === "Subject in2")?.createdById).toBe(rep2.id);
  });

  it("only reads mailboxes that are due, and only the user's own on request", async () => {
    const { box, deps } = mailbox(rep.email, {});
    expect(await syncDueMailboxes(org.id, new Date(NOW.getTime() + 60_000), deps)).toBe(0);
    expect(await syncDueMailboxes(org.id, new Date(NOW.getTime() + 16 * 60_000), deps)).toBe(2);
    expect(box.calls).toBe(2);
    const mine = await org.db.mailboxConnection.findFirstOrThrow({ where: { userId: rep.id } });
    await expect(syncMine(rep2, { itemId: mine.id }, deps)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    await expect(syncMine(outsider, { itemId: mine.id }, deps)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });

  it("honours the user's choice of what to sync", async () => {
    const mine = await org.db.mailboxConnection.findFirstOrThrow({ where: { userId: rep.id } });
    await saveMailboxOptions(rep, { connectionId: mine.id, syncMail: false, syncCalendar: true });
    const { box, deps } = mailbox(rep.email, { mail: [mail("off1")] });
    const out = await syncMailbox(org.id, mine.id, deps);
    expect(box.calls).toBe(0);
    expect(out.added).toBe(0);
    await saveMailboxOptions(rep, { connectionId: mine.id, syncMail: true, syncCalendar: true });
    await expect(
      saveMailboxOptions(rep2, { connectionId: mine.id, syncMail: false, syncCalendar: false }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("keeps the whole text only once an admin turns that on", async () => {
    await expect(saveSyncFullBody(rep, { fullBody: true })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await saveSyncFullBody(admin, { fullBody: true });
    const mine = await org.db.mailboxConnection.findFirstOrThrow({ where: { userId: rep.id } });
    const { deps } = mailbox(rep.email, { mail: [mail("full1")] });
    await syncMailbox(org.id, mine.id, deps);
    const row = (await events()).find((e) => e.title === "Subject full1");
    expect(row?.body).toBe("Whole text full1");
    await saveSyncFullBody(admin, { fullBody: false });
  });

  it("stores a failure in words, logs it, and asks to reconnect when access is refused", async () => {
    const mine = await org.db.mailboxConnection.findFirstOrThrow({ where: { userId: rep.id } });
    const { box, deps } = mailbox(rep.email, {});
    box.fail = 503;
    const down = await syncMailbox(org.id, mine.id, deps);
    expect(down.error).toContain("didn't answer");
    expect(down.error).not.toContain("secret-provider-text");
    expect(
      (await org.db.mailboxConnection.findUniqueOrThrow({ where: { id: mine.id } })).status,
    ).toBe("ACTIVE");
    box.fail = 401;
    const refused = await syncMailbox(org.id, mine.id, deps);
    expect(refused.error).toContain("Connect it again");
    const row = await org.db.mailboxConnection.findUniqueOrThrow({ where: { id: mine.id } });
    expect(row.status).toBe("ERROR");
    expect(row.lastError).toBe(refused.error);
    expect(
      await org.db.integrationLog.count({ where: { adapter: "MAILBOX", status: "FAILED" } }),
    ).toBe(2);
    // The next good read clears it.
    box.fail = null;
    expect((await syncMailbox(org.id, mine.id, deps)).error).toBeNull();
    expect(
      (await org.db.mailboxConnection.findUniqueOrThrow({ where: { id: mine.id } })).status,
    ).toBe("ACTIVE");
  });
});

describe("taking things back out", () => {
  it("a private item leaves the record and never returns, from anyone's mailbox", async () => {
    const view = await getMailboxView(rep, { config });
    const item = view.recent.find((r) => r.title === "Subject in1");
    expect(item).toBeTruthy();
    expect(item!.on).toBe(`${TAG} Customer`);
    await expect(markSyncedPrivate(rep2, { itemId: item!.id }, NOW)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    const before = (await org.db.account.findUniqueOrThrow({ where: { id: accountId } }))
      .engagementScore;
    await markSyncedPrivate(rep, { itemId: item!.id }, NOW);
    expect((await events()).some((e) => e.title === "Subject in1")).toBe(false);
    const after = (await org.db.account.findUniqueOrThrow({ where: { id: accountId } }))
      .engagementScore;
    expect(after).toBe(before - 3);

    const theirs = await org.db.mailboxConnection.findFirstOrThrow({ where: { userId: rep2.id } });
    const { deps } = mailbox(rep2.email, { mail: [mail("in1")] });
    expect(await syncMailbox(org.id, theirs.id, deps)).toMatchObject({ added: 0, duplicates: 1 });
    expect((await events()).some((e) => e.title === "Subject in1")).toBe(false);
  });

  it("disconnecting keeps what was added unless the user asks to remove it", async () => {
    const theirs = await org.db.mailboxConnection.findFirstOrThrow({ where: { userId: rep2.id } });
    const { box, deps } = mailbox(rep2.email, {});
    await expect(
      disconnectMailbox(rep, { connectionId: theirs.id, remove: true }, deps),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await disconnectMailbox(rep2, { connectionId: theirs.id, remove: false }, deps)).toEqual(
      {
        removed: 0,
      },
    );
    expect(box.revoked).toBe(1);
    const row = await org.db.mailboxConnection.findUniqueOrThrow({ where: { id: theirs.id } });
    expect(row).toMatchObject({ status: "REVOKED", accessTokenEnc: "", refreshTokenEnc: null });
    expect((await events()).some((e) => e.title === "Subject in2")).toBe(true);
    // A revoked mailbox is not read again.
    expect((await syncMailbox(org.id, theirs.id, deps)).error).toBeTruthy();
    expect(await syncDueMailboxes(org.id, new Date(NOW.getTime() + 86_400_000), deps)).toBe(1);
  });

  it("disconnecting with removal takes the mailbox's events and lead messages away", async () => {
    const mine = await org.db.mailboxConnection.findFirstOrThrow({ where: { userId: rep.id } });
    const { deps } = mailbox(rep.email, {});
    const added = await org.db.syncedItem.count({
      where: { connectionId: mine.id, private: false },
    });
    const out = await disconnectMailbox(rep, { connectionId: mine.id, remove: true }, deps);
    expect(out.removed).toBe(added);
    const left = await events();
    // Only the colleague's own item is still there.
    expect(left.map((e) => e.title)).toEqual(["Subject in2"]);
    expect(await org.db.leadMessage.count({ where: { leadId } })).toBe(0);
    // The private mark survives, so that item still never returns.
    expect(await org.db.syncedItem.count({ where: { connectionId: mine.id, private: true } })).toBe(
      1,
    );
    expect((await getMailboxView(rep, { config })).connections).toEqual([]);
    const audit = await org.db.auditLog.findMany({
      where: { entity: "MailboxConnection", entityId: mine.id, action: "DELETE" },
    });
    expect(audit).toHaveLength(1);
  });
});
