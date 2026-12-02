import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import type { AppError } from "@/lib/errors";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { acceptInvite, inviteMember, resendInvite, revokeInvite } from "./mutations";
import { getInviteView, listInvites } from "./queries";

// ADR-005 for invitations (E12-13): an admin of organisation A never sees, re-sends or revokes
// an invite of organisation B, and an invite for one organisation is accepted into that one only.
const TAG = `ii${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const NOW = new Date("2026-12-01T10:00:00Z");
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;

type Sent = { to: string; subject: string; text?: string };
function mailbox() {
  const sent: Sent[] = [];
  return {
    sent,
    email: {
      send: async (msg: Sent) => {
        sent.push(msg);
        return { ok: true, data: { messageId: "m1" }, logId: null } as const;
      },
    },
    token: () => /\/invite\/([A-Za-z0-9_-]+)/.exec(sent.at(-1)?.text ?? "")![1]!,
  };
}

let orgA: TestOrg;
let orgB: TestOrg;
let adminA: SessionUser;
let adminB: SessionUser;
let inviteB: string;
let tokenB: string;
const emailB = `${TAG}-guest@test.local`;

const invitesOfB = () =>
  db.invite.findMany({ where: { organisationId: orgB.id }, orderBy: { id: "asc" } });

beforeAll(async () => {
  orgA = await createTestOrg(`${TAG}a`, `${TAG} A Ltd`);
  orgB = await createTestOrg(`${TAG}b`, `${TAG} B Ltd`);
  adminA = await orgA.user("admin", "ADMIN");
  adminB = await orgB.user("admin", "ADMIN");
  const box = mailbox();
  inviteB = (
    await inviteMember(adminB, { email: emailB, role: "MANAGER" }, { email: box.email, now: NOW })
  ).id;
  tokenB = box.token();
});

afterAll(async () => {
  await orgA.remove();
  await orgB.remove();
});

describe("invitations stay inside their organisation", () => {
  it("A's admin does not see B's pending invites", async () => {
    expect(await listInvites(adminA, NOW)).toEqual([]);
    expect((await listInvites(adminB, NOW)).map((r) => r.id)).toEqual([inviteB]);
  });

  it("A's admin can neither re-send nor revoke B's invite", async () => {
    const before = await invitesOfB();
    const box = mailbox();
    expect((await caught(resendInvite(adminA, inviteB, { email: box.email }))).code).toBe(
      "NOT_FOUND",
    );
    expect((await caught(revokeInvite(adminA, inviteB))).code).toBe("NOT_FOUND");
    expect(box.sent).toHaveLength(0);
    expect(await invitesOfB()).toEqual(before);
    expect(await db.auditLog.count({ where: { organisationId: orgA.id, entity: "Invite" } })).toBe(
      0,
    );
  });

  it("the same email can hold an invite in each organisation, each its own", async () => {
    const box = mailbox();
    const own = await inviteMember(
      adminA,
      { email: emailB, role: "READONLY" },
      { email: box.email, now: NOW },
    );
    expect(box.token()).not.toBe(tokenB);
    expect((await listInvites(adminA, NOW)).map((r) => r.id)).toEqual([own.id]);
    await revokeInvite(adminA, own.id);
    expect((await invitesOfB()).map((i) => i.id)).toEqual([inviteB]);
  });

  it("B's link joins B, with B's role, and never A", async () => {
    expect(await getInviteView(tokenB, NOW)).toMatchObject({ organisationName: `${TAG} B Ltd` });
    const result = await acceptInvite(
      tokenB,
      { name: "Guest Person", password: "long-enough-1" },
      null,
      NOW,
    );
    expect(result.organisationId).toBe(orgB.id);
    const memberships = await db.membership.findMany({ where: { userId: result.userId } });
    expect(memberships).toHaveLength(1);
    expect(memberships[0]).toMatchObject({ organisationId: orgB.id, role: "MANAGER" });
    expect(await db.membership.count({ where: { organisationId: orgA.id } })).toBe(1);
    // The acceptance is in B's audit log, not A's.
    expect(await db.auditLog.count({ where: { organisationId: orgB.id, entityId: inviteB } })).toBe(
      2,
    );
    expect(await db.auditLog.count({ where: { organisationId: orgA.id, entityId: inviteB } })).toBe(
      0,
    );
  });

  it("a person signed in to A who accepts B's invite joins B and keeps their place in A", async () => {
    const box = mailbox();
    await inviteMember(
      adminB,
      { email: adminA.email, role: "REP" },
      { email: box.email, now: NOW },
    );
    const result = await acceptInvite(box.token(), {}, { id: adminA.id, email: adminA.email }, NOW);
    expect(result.organisationId).toBe(orgB.id);
    const mine = await db.membership.findMany({ where: { userId: adminA.id } });
    expect(mine.map((m) => `${m.organisationId}:${m.role}`).sort()).toEqual(
      [`${orgA.id}:ADMIN`, `${orgB.id}:REP`].sort(),
    );
  });
});
