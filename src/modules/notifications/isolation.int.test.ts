import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import type { AppError } from "@/lib/errors";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { createNotification, markAllNotificationsRead, markNotificationRead } from "./mutations";
import { countUnread, getNotificationFeed, listNotifications } from "./queries";

// ADR-005: the bell belongs to an organisation. One person who is a member of two sees in each
// only what was created for that organisation, and cannot mark the other's read from here.
const TAG = `nti${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
let orgA: TestOrg;
let orgB: TestOrg;
/** The same person, as their session reads in A and in B. */
let inA: SessionUser;
let inB: SessionUser;
let managerA: SessionUser;
let managerB: SessionUser;
let noteA: string;
let noteB: string;

const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;
const draft = (title: string) => ({
  userId: inA.id,
  kind: "INSIGHT" as const,
  title,
  body: "b",
  href: "/x",
});
const readAt = async (org: TestOrg, id: string) =>
  (await org.db.notification.findUniqueOrThrow({ where: { id } })).readAt;

beforeAll(async () => {
  orgA = await createTestOrg(`${TAG}-a`);
  orgB = await createTestOrg(`${TAG}-b`);
  managerA = await orgA.user("mgr", "MANAGER");
  managerB = await orgB.user("mgr", "MANAGER");
  inA = await orgA.user("shared", "REP", "north");
  await db.membership.create({
    data: { userId: inA.id, organisationId: orgB.id, role: "MANAGER", teamId: "south" },
  });
  inB = { ...inA, organisationId: orgB.id, role: "MANAGER", teamId: "south" };

  expect(await createNotification(orgA.id, draft(`${TAG} from A`), managerA.id)).toBe(1);
  expect(await createNotification(orgB.id, draft(`${TAG} from B`), managerB.id)).toBe(1);
  noteA = (await orgA.db.notification.findFirstOrThrow({ where: { userId: inA.id } })).id;
  noteB = (await orgB.db.notification.findFirstOrThrow({ where: { userId: inA.id } })).id;
});

afterAll(async () => {
  // B first: the shared person was made for A and is removed with it.
  await orgB?.remove();
  await orgA?.remove();
});

describe("a member of two organisations", () => {
  it("has one notification stored in each organisation", async () => {
    expect(noteA).not.toBe(noteB);
    const rows = await db.notification.findMany({
      where: { userId: inA.id },
      select: { id: true, organisationId: true },
    });
    expect(rows.sort((x, y) => x.id.localeCompare(y.id))).toEqual(
      [
        { id: noteA, organisationId: orgA.id },
        { id: noteB, organisationId: orgB.id },
      ].sort((x, y) => x.id.localeCompare(y.id)),
    );
  });

  it("sees in each organisation only the notifications created for it", async () => {
    expect((await listNotifications(inA)).map((n) => [n.id, n.title])).toEqual([
      [noteA, `${TAG} from A`],
    ]);
    expect((await listNotifications(inB)).map((n) => [n.id, n.title])).toEqual([
      [noteB, `${TAG} from B`],
    ]);
    expect(await countUnread(inA)).toBe(1);
    expect(await countUnread(inB)).toBe(1);
    expect(await getNotificationFeed(inA)).toMatchObject({ unread: 1, items: [{ id: noteA }] });
    // More arrives in B: the bell in A does not move.
    await createNotification(orgB.id, draft(`${TAG} more from B`), managerB.id);
    expect(await countUnread(inA)).toBe(1);
    expect(await countUnread(inB)).toBe(2);
    expect((await listNotifications(inA)).map((n) => n.id)).toEqual([noteA]);
  });

  it("cannot mark the other organisation's notification read", async () => {
    expect((await caught(markNotificationRead(inA, noteB))).code).toBe("NOT_FOUND");
    expect(await readAt(orgB, noteB)).toBeNull();
    expect(await countUnread(inB)).toBe(2);
    expect(await orgA.db.auditLog.count({ where: { entityId: noteB } })).toBe(0);
    expect(await orgB.db.auditLog.count({ where: { entityId: noteB } })).toBe(0);
    // And the other way round.
    expect((await caught(markNotificationRead(inB, noteA))).code).toBe("NOT_FOUND");
    expect(await readAt(orgA, noteA)).toBeNull();
  });

  it("marking one read, or all read, in one organisation leaves the other's unread", async () => {
    await markNotificationRead(inA, noteA);
    expect(await readAt(orgA, noteA)).not.toBeNull();
    expect(await readAt(orgB, noteB)).toBeNull();
    expect(await orgA.db.auditLog.count({ where: { entity: "Notification" } })).toBe(1);
    expect(await orgB.db.auditLog.count({ where: { entity: "Notification" } })).toBe(0);

    await createNotification(orgA.id, draft(`${TAG} again from A`), managerA.id);
    expect(await markAllNotificationsRead(inA)).toBe(1);
    expect(await countUnread(inA)).toBe(0);
    expect(await countUnread(inB)).toBe(2);
    expect(await readAt(orgB, noteB)).toBeNull();

    // In B, the same person marks their own read there.
    await markNotificationRead(inB, noteB);
    expect(await readAt(orgB, noteB)).not.toBeNull();
    expect(await countUnread(inB)).toBe(1);
  });
});
