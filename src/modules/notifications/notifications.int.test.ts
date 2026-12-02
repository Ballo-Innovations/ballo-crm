import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import {
  changeOpportunityStage,
  convertLead,
  createLead,
  createOpportunity,
  updateOpportunity,
} from "@/modules/pipeline/mutations";

import {
  createNotification,
  createNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from "./mutations";
import { countUnread, getNotificationFeed, listNotifications } from "./queries";

// The bell against a real database: stored per user, never for the actor, marked read with an
// audit row, and produced by the pipeline's writes.
const TAG = `ntf${Date.now().toString(36)}`;
const userIds: string[] = [];
let rep: SessionUser;
let other: SessionUser;
let manager: SessionUser;
let accountId: string;

async function caught(p: Promise<unknown>): Promise<AppError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof AppError) return e;
    throw e;
  }
  throw new Error("expected an AppError");
}

const kinds = async (u: SessionUser) => (await listNotifications(u)).map((n) => n.kind);

beforeAll(async () => {
  const mk = async (s: string, role: SessionUser["role"], teamId: string | null) => {
    const u = await db.user.create({
      data: { email: `${TAG}-${s}@test.local`, name: `User ${s}`, password: "x", role, teamId },
    });
    userIds.push(u.id);
    return { id: u.id, email: u.email, name: u.name, role: u.role, teamId: u.teamId };
  };
  rep = await mk("rep", "REP", `${TAG}-a`);
  other = await mk("other", "REP", `${TAG}-b`);
  manager = await mk("mgr", "MANAGER", null);
  accountId = (
    await db.account.create({
      data: { name: `${TAG} Kafue Foods`, sector: "RETAIL", ownerId: rep.id },
    })
  ).id;
});

afterAll(async () => {
  await db.auditLog.deleteMany({ where: { actorId: { in: userIds } } });
  await db.lead.deleteMany({ where: { company: { startsWith: TAG } } });
  await db.opportunity.deleteMany({ where: { account: { name: { startsWith: TAG } } } });
  await db.contact.deleteMany({ where: { account: { name: { startsWith: TAG } } } });
  await db.account.deleteMany({ where: { name: { startsWith: TAG } } });
  await db.user.deleteMany({ where: { id: { in: userIds } } });
});

describe("createNotification", () => {
  it("stores one for the recipient and none for the actor or nobody", async () => {
    const draft = {
      userId: rep.id,
      kind: "INSIGHT" as const,
      title: `${TAG} hi`,
      body: "b",
      href: "/x",
    };
    expect(await createNotification(draft, manager.id)).toBe(1);
    expect(await createNotification(draft, rep.id)).toBe(0);
    expect(await createNotifications([null, { ...draft, userId: null }], manager.id)).toBe(0);
    const [n] = await listNotifications(rep);
    expect(n).toMatchObject({ title: `${TAG} hi`, body: "b", href: "/x", read: false });
  });

  it("never throws, even for a user that does not exist", async () => {
    await expect(
      createNotification({ userId: "missing-user", kind: "INSIGHT", title: "t", body: "b" }, null),
    ).resolves.toBe(0);
  });
});

describe("queries", () => {
  it("list newest first, only the caller's own, with the unread count", async () => {
    await db.notification.deleteMany({ where: { userId: { in: [rep.id, other.id] } } });
    await db.notification.createMany({
      data: [
        {
          userId: rep.id,
          kind: "INSIGHT",
          title: "old",
          body: "b",
          createdAt: new Date(Date.now() - 60_000),
        },
        { userId: rep.id, kind: "INSIGHT", title: "new", body: "b", readAt: new Date() },
        { userId: other.id, kind: "INSIGHT", title: "theirs", body: "b" },
      ],
    });
    const feed = await getNotificationFeed(rep);
    expect(feed.items.map((n) => n.title)).toEqual(["new", "old"]);
    expect(feed.items.map((n) => n.read)).toEqual([true, false]);
    expect(feed.unread).toBe(1);
    expect(await countUnread(other)).toBe(1);
  });

  it("caps the list", async () => {
    await db.notification.createMany({
      data: Array.from({ length: 25 }, (_, i) => ({
        userId: other.id,
        kind: "INSIGHT" as const,
        title: `n${i}`,
        body: "b",
      })),
    });
    expect((await listNotifications(other)).length).toBe(20);
    expect((await listNotifications(other, 500)).length).toBe(26);
  });
});

describe("mark read", () => {
  it("marks one of your own read, audited, and is idempotent", async () => {
    const n = await db.notification.create({
      data: { userId: rep.id, kind: "INSIGHT", title: "one", body: "b" },
    });
    await markNotificationRead(rep, n.id);
    expect(
      (await db.notification.findUniqueOrThrow({ where: { id: n.id } })).readAt,
    ).not.toBeNull();
    const audits = await db.auditLog.count({
      where: { entity: "Notification", entityId: n.id, actorId: rep.id },
    });
    expect(audits).toBe(1);
    await markNotificationRead(rep, n.id);
    expect(await db.auditLog.count({ where: { entity: "Notification", entityId: n.id } })).toBe(1);
  });

  it("cannot touch someone else's, and rejects a bad id", async () => {
    const n = await db.notification.create({
      data: { userId: other.id, kind: "INSIGHT", title: "theirs", body: "b" },
    });
    expect((await caught(markNotificationRead(rep, n.id))).code).toBe("NOT_FOUND");
    expect((await db.notification.findUniqueOrThrow({ where: { id: n.id } })).readAt).toBeNull();
    expect((await caught(markNotificationRead(rep, ""))).code).toBe("VALIDATION");
    expect((await caught(markNotificationRead(rep, 42))).code).toBe("VALIDATION");
  });

  it("marks all of yours read and leaves others alone", async () => {
    await db.notification.create({
      data: { userId: rep.id, kind: "INSIGHT", title: "a", body: "b" },
    });
    const before = await countUnread(other);
    expect(await markAllNotificationsRead(rep)).toBeGreaterThan(0);
    expect(await countUnread(rep)).toBe(0);
    expect(await countUnread(other)).toBe(before);
    expect(await markAllNotificationsRead(rep)).toBe(0);
    expect(
      await db.auditLog.count({
        where: { entity: "Notification", entityId: rep.id, actorId: rep.id },
      }),
    ).toBe(1);
  });
});

describe("producers", () => {
  const dealInput = (name: string) => ({
    accountId,
    name: `${TAG} ${name}`,
    amount: "1,000,000",
    closeDate: "2027-03-31",
    productCodes: "",
    competitorPresent: "false",
    budgetConfirmed: "false",
  });

  it("a manager's deal on your account, stage move and edit tell the owner; your own do not", async () => {
    await db.notification.deleteMany({ where: { userId: { in: [rep.id, manager.id] } } });
    const mine = await createOpportunity(rep, dealInput("mine"));
    await changeOpportunityStage(rep, mine.id, { stage: "DISCOVER" });
    await updateOpportunity(rep, mine.id, dealInput("mine edited"));
    expect(await kinds(rep)).toEqual([]);

    await changeOpportunityStage(manager, mine.id, { stage: "PROPOSE" });
    await updateOpportunity(manager, mine.id, dealInput("mine again"));
    const theirs = await createOpportunity(manager, dealInput("by manager"));
    expect(await kinds(rep)).toEqual([
      "ACCOUNT_DEAL_CREATED",
      "DEAL_UPDATED",
      "DEAL_STAGE_CHANGED",
    ]);
    const stage = (await listNotifications(rep))[2];
    expect(stage).toMatchObject({
      body: "User mgr moved it from Discover to Propose.",
      href: `/pipeline?open=${mine.id}`,
    });
    expect((await listNotifications(rep))[0].href).toBe(`/pipeline?open=${theirs.id}`);
    expect(await kinds(manager)).toEqual([]);
  });

  it("converting your lead tells you, and the deal points at the new opportunity", async () => {
    await db.notification.deleteMany({ where: { userId: rep.id } });
    const lead = await createLead(rep, {
      company: `${TAG} Lusaka Grain`,
      contactName: "Mwila Banda",
      email: "",
      phone: "",
      sector: "RETAIL",
      source: "",
      status: "NEW",
      notes: "",
    });
    const res = await convertLead(manager, lead.id, {
      accountId,
      name: `${TAG} Grain deal`,
      amount: "500,000",
      closeDate: "2027-05-31",
      productCodes: "",
    });
    const feed = await listNotifications(rep);
    expect(feed.map((n) => n.kind).sort()).toEqual(["ACCOUNT_DEAL_CREATED", "LEAD_CONVERTED"]);
    expect(feed.find((n) => n.kind === "LEAD_CONVERTED")?.href).toBe(
      `/pipeline?open=${res.opportunityId}`,
    );
  });
});
