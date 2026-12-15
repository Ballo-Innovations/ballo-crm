import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import type { AppError } from "@/lib/errors";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import {
  afterReply,
  assignThread,
  claimThread,
  markReplying,
  saveResponseTime,
  setThreadClosed,
} from "./mutations";
import { getResponseTimes, getThreadInbox, listInbox } from "./queries";

// E14-09 and E21-11 against a real database: Mine, Unassigned and Team views; claim and
// assign; closed until the next message; the "writing a reply" mark; the customer's wait and
// overdue; median response times per rep; and nothing crossing between organisations.
const TAG = `ib${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const T0 = new Date("2026-12-07T08:00:00Z");
const min = (n: number) => new Date(T0.getTime() + n * 60_000);
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;
const ALL = { q: "", channel: "all" as const, unread: false, status: "any" as const };

let org: TestOrg;
let other: TestOrg;
let admin: SessionUser;
let manager: SessionUser;
let rep: SessionUser;
let mate: SessionUser;
let far: SessionUser;
let readonly: SessionUser;
let outsider: SessionUser;
let accountId = "";

async function contact(o: TestOrg, account: string, first: string) {
  return (
    await o.db.contact.create({
      data: { accountId: account, firstName: first, lastName: TAG, phone: "+260971000001" },
    })
  ).id;
}

async function message(
  o: TestOrg,
  account: string,
  contactId: string,
  direction: "IN" | "OUT",
  at: Date,
  by: SessionUser | null = null,
) {
  await o.db.engagementEvent.create({
    data: {
      accountId: account,
      contactId,
      type: "SMS",
      title: direction === "IN" ? "Reply" : "SMS",
      body: `${direction} at ${at.toISOString()}`,
      occurredAt: at,
      createdById: by?.id ?? null,
      meta: { direction, channel: "sms", ...(direction === "OUT" ? { status: "SENT" } : {}) },
    },
  });
}

const rowOf = async (user: SessionUser, contactId: string, now: Date) =>
  (await listInbox(user, { ...ALL, view: "all" }, now)).rows.find((r) => r.contactId === contactId);

beforeAll(async () => {
  org = await createTestOrg(TAG);
  other = await createTestOrg(`${TAG}x`);
  admin = await org.user("admin", "ADMIN", null);
  manager = await org.user("mgr", "MANAGER", null);
  rep = await org.user("rep", "REP", `${TAG}-a`);
  mate = await org.user("mate", "REP", `${TAG}-a`);
  far = await org.user("far", "REP", `${TAG}-b`);
  readonly = await org.user("ro", "READONLY", null);
  outsider = await other.user("out", "MANAGER", null);
  accountId = (
    await org.db.account.create({
      data: { name: `${TAG} Kafue Foods`, sector: "RETAIL", ownerId: rep.id },
    })
  ).id;
});

afterAll(async () => {
  await org.remove();
  await other.remove();
});

describe("claiming and assigning", () => {
  it("a new conversation sits in Unassigned until someone claims it", async () => {
    const c = await contact(org, accountId, "Claim");
    await message(org, accountId, c, "IN", min(0));
    const before = await listInbox(manager, { ...ALL, view: "unassigned" }, min(1));
    expect(before.rows.map((r) => r.contactId)).toContain(c);
    expect((await getThreadInbox(rep, c, min(1)))?.canClaim).toBe(true);

    expect(await claimThread(rep, { contactId: c }, min(2))).toEqual({
      contactId: c,
      assigneeId: rep.id,
    });
    const mine = await listInbox(rep, { ...ALL, view: "mine" }, min(3));
    expect(mine.rows.map((r) => r.contactId)).toContain(c);
    const unassigned = await listInbox(manager, { ...ALL, view: "unassigned" }, min(3));
    expect(unassigned.rows.map((r) => r.contactId)).not.toContain(c);
    expect((await rowOf(manager, c, min(3)))?.inbox.assignee).toEqual({
      id: rep.id,
      name: rep.name,
    });
    const audit = await org.db.auditLog.findFirst({
      where: { entity: "InboxThread", actorId: rep.id },
    });
    expect(audit).not.toBeNull();
  });

  it("a rep cannot take a conversation a colleague holds; the error names them", async () => {
    const c = await contact(org, accountId, "Held");
    await message(org, accountId, c, "IN", min(0));
    await claimThread(rep, { contactId: c }, min(1));
    const err = await caught(claimThread(mate, { contactId: c }, min(2)));
    expect(err.code).toBe("CONFLICT");
    expect(err.message).toContain(rep.name);
    expect((await getThreadInbox(mate, c, min(2)))?.canClaim).toBe(false);
    // Claiming your own again changes nothing.
    expect(await claimThread(rep, { contactId: c }, min(3))).toMatchObject({ assigneeId: rep.id });
  });

  it("a manager gives a conversation to someone, who is told in the bell", async () => {
    const c = await contact(org, accountId, "Given");
    await message(org, accountId, c, "IN", min(0));
    expect(await assignThread(manager, { contactId: c, assigneeId: mate.id }, min(1))).toEqual({
      contactId: c,
      assigneeId: mate.id,
    });
    expect((await rowOf(manager, c, min(2)))?.inbox.assignee?.id).toBe(mate.id);
    const bell = await org.db.notification.findMany({
      where: { userId: mate.id, href: `/messages?c=${c}` },
    });
    expect(bell).toHaveLength(1);
    // And takes it back to Unassigned.
    expect(await assignThread(manager, { contactId: c, assigneeId: null }, min(3))).toEqual({
      contactId: c,
      assigneeId: null,
    });
    expect((await rowOf(manager, c, min(4)))?.inbox.assignee).toBeNull();
  });

  it("a rep cannot give a conversation away, and lets go of their own only", async () => {
    const c = await contact(org, accountId, "Mine");
    await message(org, accountId, c, "IN", min(0));
    await claimThread(rep, { contactId: c }, min(1));
    expect((await caught(assignThread(rep, { contactId: c, assigneeId: mate.id }))).code).toBe(
      "FORBIDDEN",
    );
    expect((await caught(assignThread(mate, { contactId: c, assigneeId: null }))).code).toBe(
      "FORBIDDEN",
    );
    expect(await assignThread(rep, { contactId: c, assigneeId: null }, min(2))).toMatchObject({
      assigneeId: null,
    });
  });

  it("refuses someone who cannot send messages, or is not in the organisation", async () => {
    const c = await contact(org, accountId, "Wrong");
    await message(org, accountId, c, "IN", min(0));
    expect(
      (await caught(assignThread(manager, { contactId: c, assigneeId: readonly.id }))).code,
    ).toBe("VALIDATION");
    expect(
      (await caught(assignThread(manager, { contactId: c, assigneeId: outsider.id }))).code,
    ).toBe("VALIDATION");
    expect((await caught(claimThread(readonly, { contactId: c }))).code).toBe("FORBIDDEN");
  });

  it("the first person to reply to an unassigned conversation becomes its owner", async () => {
    const c = await contact(org, accountId, "Reply");
    await message(org, accountId, c, "IN", min(0));
    await afterReply(org.id, mate.id, c, min(3));
    expect((await rowOf(manager, c, min(4)))?.inbox.assignee?.id).toBe(mate.id);
    // A later reply by someone else does not move it.
    await afterReply(org.id, rep.id, c, min(5));
    expect((await rowOf(manager, c, min(6)))?.inbox.assignee?.id).toBe(mate.id);
  });
});

describe("views", () => {
  it("Team shows what the viewer's team holds, and the counts follow", async () => {
    const mineC = await contact(org, accountId, "TeamMine");
    const mateC = await contact(org, accountId, "TeamMate");
    const farC = await contact(org, accountId, "TeamFar");
    for (const c of [mineC, mateC, farC]) await message(org, accountId, c, "IN", min(0));
    await assignThread(manager, { contactId: mineC, assigneeId: rep.id }, min(1));
    await assignThread(manager, { contactId: mateC, assigneeId: mate.id }, min(1));
    await assignThread(manager, { contactId: farC, assigneeId: far.id }, min(1));

    const team = await listInbox(rep, { ...ALL, view: "team" }, min(2));
    const ids = team.rows.map((r) => r.contactId);
    expect(ids).toContain(mineC);
    expect(ids).toContain(mateC);
    expect(ids).not.toContain(farC);
    expect(team.counts.team).toBe(team.rows.length);
    const mine = await listInbox(rep, { ...ALL, view: "mine" }, min(2));
    expect(mine.rows.every((r) => r.inbox.assignee?.id === rep.id)).toBe(true);
    expect(mine.counts.mine).toBe(mine.rows.length);
  });
});

describe("status", () => {
  it("is open, then waiting after our reply, closed when closed, and reopened by a message", async () => {
    const c = await contact(org, accountId, "Status");
    await message(org, accountId, c, "IN", min(0));
    expect((await rowOf(rep, c, min(1)))?.inbox.status).toBe("OPEN");
    await message(org, accountId, c, "OUT", min(5), rep);
    expect((await rowOf(rep, c, min(6)))?.inbox.status).toBe("WAITING");

    await setThreadClosed(rep, { contactId: c, closed: true }, min(7));
    expect((await rowOf(rep, c, min(8)))?.inbox.status).toBe("CLOSED");
    expect((await getThreadInbox(rep, c, min(8)))?.status).toBe("CLOSED");
    const closed = await listInbox(rep, { ...ALL, view: "all", status: "CLOSED" }, min(8));
    expect(closed.rows.map((r) => r.contactId)).toContain(c);
    const open = await listInbox(rep, { ...ALL, view: "all", status: "OPEN" }, min(8));
    expect(open.rows.map((r) => r.contactId)).not.toContain(c);

    await message(org, accountId, c, "IN", min(20));
    expect((await rowOf(rep, c, min(21)))?.inbox.status).toBe("OPEN");

    await setThreadClosed(rep, { contactId: c, closed: true }, min(22));
    await setThreadClosed(rep, { contactId: c, closed: false }, min(23));
    expect((await rowOf(rep, c, min(24)))?.inbox.status).toBe("OPEN");
    expect((await caught(setThreadClosed(readonly, { contactId: c, closed: true }))).code).toBe(
      "FORBIDDEN",
    );
  });
});

describe("the customer's wait", () => {
  it("counts from their first unanswered message and turns overdue past the response time", async () => {
    const c = await contact(org, accountId, "Wait");
    await message(org, accountId, c, "IN", min(0));
    await message(org, accountId, c, "OUT", min(4), rep);
    await message(org, accountId, c, "IN", min(10));
    await message(org, accountId, c, "IN", min(15));

    const soon = await rowOf(rep, c, min(30));
    expect(soon?.inbox.waitingSince).toEqual(min(10));
    expect(soon?.inbox.overdue).toBe(false);
    // The default response time is 60 minutes.
    const late = await rowOf(rep, c, min(71));
    expect(late?.inbox.overdue).toBe(true);
    const bar = await getThreadInbox(rep, c, min(71));
    expect(bar).toMatchObject({ waitingSince: min(10), overdue: true, responseMinutes: 60 });

    await message(org, accountId, c, "OUT", min(80), rep);
    const answered = await rowOf(rep, c, min(200));
    expect(answered?.inbox.waitingSince).toBeNull();
    expect(answered?.inbox.overdue).toBe(false);
  });

  it("follows the organisation's own response time, which only an admin sets", async () => {
    const o = await createTestOrg(`${TAG}r`);
    try {
      const boss = await o.user("boss", "ADMIN", null);
      const lead = await o.user("lead", "MANAGER", null);
      const acc = (
        await o.db.account.create({
          data: { name: `${TAG} Quick`, sector: "RETAIL", ownerId: boss.id },
        })
      ).id;
      const c = await contact(o, acc, "Quick");
      await message(o, acc, c, "IN", min(0));
      expect((await rowOf(boss, c, min(20)))?.inbox.overdue).toBe(false);
      expect((await caught(saveResponseTime(lead, { minutes: 15 }))).code).toBe("FORBIDDEN");
      expect((await caught(saveResponseTime(boss, { minutes: 1 }))).code).toBe("VALIDATION");
      expect(await saveResponseTime(boss, { minutes: "15" })).toEqual({ minutes: 15 });
      expect((await rowOf(boss, c, min(20)))?.inbox.overdue).toBe(true);
      // Another organisation keeps its own.
      expect((await getResponseTimes(manager, {}, min(20))).responseMinutes).toBe(60);
    } finally {
      await o.remove();
    }
  });
});

describe("who else is writing", () => {
  it("the second person sees who is replying; the mark lapses and is cleared on send", async () => {
    const c = await contact(org, accountId, "Collide");
    await message(org, accountId, c, "IN", min(0));
    const now = new Date("2026-12-07T09:00:00Z");
    const plus = (s: number) => new Date(now.getTime() + s * 1000);

    expect(await markReplying(rep, { contactId: c, typing: true }, now)).toEqual({
      replying: null,
    });
    // Opening the conversation, before typing anything.
    expect(await markReplying(mate, { contactId: c, typing: false }, plus(3))).toEqual({
      replying: { id: rep.id, name: rep.name },
    });
    expect((await getThreadInbox(mate, c, plus(3)))?.replying).toEqual({
      id: rep.id,
      name: rep.name,
    });
    // Typing too does not take the mark from the first person.
    expect((await markReplying(mate, { contactId: c, typing: true }, plus(5))).replying?.id).toBe(
      rep.id,
    );
    expect((await markReplying(rep, { contactId: c, typing: true }, plus(8))).replying).toBeNull();

    // The first person stops: the mark lapses after the window.
    expect(
      (await markReplying(mate, { contactId: c, typing: false }, plus(60))).replying,
    ).toBeNull();

    // A reply clears the sender's own mark at once.
    await markReplying(rep, { contactId: c, typing: true }, plus(70));
    await afterReply(org.id, rep.id, c, plus(72));
    expect(
      (await markReplying(mate, { contactId: c, typing: false }, plus(73))).replying,
    ).toBeNull();

    // Clearing the box clears the mark.
    await markReplying(mate, { contactId: c, typing: true }, plus(80));
    await markReplying(mate, { contactId: c, typing: false }, plus(82));
    expect(
      (await markReplying(rep, { contactId: c, typing: false }, plus(83))).replying,
    ).toBeNull();
  });
});

describe("response times", () => {
  it("gives each rep's median first response and reply time for a date range", async () => {
    const o = await createTestOrg(`${TAG}t`);
    try {
      const boss = await o.user("boss", "MANAGER", null);
      const a = await o.user("a", "REP", null);
      const b = await o.user("b", "REP", null);
      const acc = (
        await o.db.account.create({
          data: { name: `${TAG} Timed`, sector: "RETAIL", ownerId: a.id },
        })
      ).id;
      const c1 = await contact(o, acc, "One");
      const c2 = await contact(o, acc, "Two");
      const c3 = await contact(o, acc, "Three");
      // a: first responses of 10 and 30 minutes, and a later reply of 20 minutes.
      await message(o, acc, c1, "IN", min(0));
      await message(o, acc, c1, "OUT", min(10), a);
      await message(o, acc, c1, "IN", min(100));
      await message(o, acc, c1, "OUT", min(120), a);
      await message(o, acc, c2, "IN", min(0));
      await message(o, acc, c2, "OUT", min(30), a);
      // b: one first response of 40 minutes; an unanswered message is not counted.
      await message(o, acc, c3, "IN", min(0));
      await message(o, acc, c3, "OUT", min(40), b);
      await message(o, acc, c3, "IN", min(200));

      const out = await getResponseTimes(boss, { from: "2026-12-07", to: "2026-12-07" }, min(300));
      expect(out).toMatchObject({ fromDay: "2026-12-07", toDay: "2026-12-07" });
      expect(out.rows).toEqual([
        {
          repId: a.id,
          name: a.name,
          replies: 3,
          firstResponses: 2,
          firstMedianMs: 20 * 60_000,
          replyMedianMs: 20 * 60_000,
        },
        {
          repId: b.id,
          name: b.name,
          replies: 1,
          firstResponses: 1,
          firstMedianMs: 40 * 60_000,
          replyMedianMs: 40 * 60_000,
        },
      ]);
      // A range with no customer messages has no rows.
      expect(
        (await getResponseTimes(boss, { from: "2026-11-01", to: "2026-11-02" }, min(300))).rows,
      ).toEqual([]);
      // Reps do not see the team's times.
      expect((await caught(getResponseTimes(a, {}, min(300)))).code).toBe("FORBIDDEN");
      expect(out.canEditTarget).toBe(false);
    } finally {
      await o.remove();
    }
  });
});

describe("isolation (ADR-005)", () => {
  it("another organisation cannot see, claim, assign, close or mark our conversations", async () => {
    const c = await contact(org, accountId, "Private");
    await message(org, accountId, c, "IN", min(0));
    await claimThread(rep, { contactId: c }, min(1));

    expect((await listInbox(outsider, { ...ALL, view: "all" }, min(2))).rows).toEqual([]);
    expect(await getThreadInbox(outsider, c, min(2))).toBeNull();
    expect((await caught(claimThread(outsider, { contactId: c }))).code).toBe("NOT_FOUND");
    expect(
      (await caught(assignThread(outsider, { contactId: c, assigneeId: outsider.id }))).code,
    ).toBe("NOT_FOUND");
    expect((await caught(setThreadClosed(outsider, { contactId: c, closed: true }))).code).toBe(
      "NOT_FOUND",
    );
    expect((await caught(markReplying(outsider, { contactId: c, typing: true }))).code).toBe(
      "NOT_FOUND",
    );
    expect((await getResponseTimes(outsider, {}, min(300))).rows).toEqual([]);
    // Nothing of theirs was written, and ours is untouched.
    expect(await other.db.inboxThread.count()).toBe(0);
    expect((await rowOf(admin, c, min(3)))?.inbox.assignee?.id).toBe(rep.id);
  });

  it("a rep cannot take a conversation on an account they cannot see", async () => {
    const hidden = (
      await org.db.account.create({
        data: { name: `${TAG} Hidden`, sector: "ENERGY", ownerId: far.id },
      })
    ).id;
    const c = await contact(org, hidden, "Hidden");
    await message(org, hidden, c, "IN", min(0));
    expect((await caught(claimThread(rep, { contactId: c }))).code).toBe("NOT_FOUND");
    expect(await getThreadInbox(rep, c, min(1))).toBeNull();
    expect(await claimThread(far, { contactId: c }, min(1))).toMatchObject({
      assigneeId: far.id,
    });
  });
});
