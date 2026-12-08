import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import type { AppError } from "@/lib/errors";
import { verifyPassword } from "@/lib/password";
import { changeUser, createUser } from "@/modules/cims/mutations";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { acceptInvite, inviteMember, resendInvite, revokeInvite } from "./mutations";
import { getInviteView, listInvites } from "./queries";
import { hashInviteToken, INVITE_DAYS } from "./service";

// E12-13 against a real database: an admin invites an email; the link works once, for seven
// days; accepting makes the membership; seats are checked at both ends; everything is audited.
const TAG = `iv${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const NOW = new Date("2026-12-01T10:00:00Z");
const DAY = 86_400_000;
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;

type Sent = { to: string; subject: string; text?: string };

/** An email adapter that keeps what it was asked to send, or fails on demand. */
function mailbox(ok = true) {
  const sent: Sent[] = [];
  return {
    sent,
    email: {
      send: async (msg: Sent) => {
        sent.push(msg);
        return ok
          ? ({ ok: true, data: { messageId: "m1" }, logId: null } as const)
          : ({ ok: false, error: { code: "NETWORK", message: "down" }, logId: null } as const);
      },
    },
    /** The token in the link of the last email. */
    token() {
      const match = /\/invite\/([A-Za-z0-9_-]+)/.exec(sent.at(-1)?.text ?? "");
      if (!match) throw new Error("No invitation link in the email.");
      return match[1]!;
    },
  };
}

let org: TestOrg;
let admin: SessionUser;
let rep: SessionUser;
const orgs: TestOrg[] = [];

const audits = (entityId: string) =>
  db.auditLog.findMany({ where: { entity: "Invite", entityId }, orderBy: { at: "asc" } });

beforeAll(async () => {
  org = await createTestOrg(TAG, `${TAG} Kafue Foods`);
  orgs.push(org);
  admin = await org.user("admin", "ADMIN");
  rep = await org.user("rep", "REP");
});

afterAll(async () => {
  for (const o of orgs) await o.remove();
});

describe("inviteMember", () => {
  it("only an admin can invite", async () => {
    const box = mailbox();
    const err = await caught(
      inviteMember(rep, { email: `${TAG}-x@test.local`, role: "REP" }, { email: box.email }),
    );
    expect(err.code).toBe("FORBIDDEN");
    expect(box.sent).toHaveLength(0);
  });

  it("refuses a bad email before anything is sent", async () => {
    const box = mailbox();
    const err = await caught(
      inviteMember(admin, { email: "nope", role: "REP" }, { email: box.email }),
    );
    expect(err.code).toBe("VALIDATION");
    expect(err.fields?.email).toBeTruthy();
    expect(box.sent).toHaveLength(0);
  });

  it("creates the invite with a hashed single-use token and an expiry, emails the link and audits it", async () => {
    const box = mailbox();
    const email = `${TAG}-new1@test.local`;
    const row = await inviteMember(
      admin,
      { email: ` ${email.toUpperCase()} `, role: "MANAGER", teamId: "north" },
      { email: box.email, now: NOW },
    );
    // A typed team name becomes a team of the organisation (E18-02).
    expect(row).toMatchObject({ email, role: "MANAGER", team: "north", expired: false });
    const north = await org.db.team.findFirstOrThrow({ where: { name: "north" } });
    expect(row.teamId).toBe(north.id);
    expect(row.expiresAt.getTime()).toBe(NOW.getTime() + INVITE_DAYS * DAY);
    expect(row).not.toHaveProperty("token");

    expect(box.sent).toHaveLength(1);
    expect(box.sent[0]!.to).toBe(email);
    expect(box.sent[0]!.subject).toContain(`${TAG} Kafue Foods`);
    const token = box.token();

    const saved = await db.invite.findUniqueOrThrow({ where: { id: row.id } });
    expect(saved).toMatchObject({
      organisationId: org.id,
      email,
      role: "MANAGER",
      teamId: north.id,
      invitedById: admin.id,
      acceptedAt: null,
    });
    // Only the hash is stored: the database alone cannot open the link.
    expect(saved.token).toBe(hashInviteToken(token));
    expect(saved.token).not.toBe(token);

    const log = await audits(row.id);
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ action: "CREATE", actorId: admin.id, organisationId: org.id });
    expect(JSON.stringify(log[0])).not.toContain(token);
    expect(JSON.stringify(log[0])).not.toContain(saved.token);
  });

  it("refuses someone who is already a member, and an email that already has an invitation", async () => {
    const box = mailbox();
    const member = await caught(
      inviteMember(admin, { email: rep.email, role: "REP" }, { email: box.email }),
    );
    expect(member.code).toBe("VALIDATION");
    expect(member.fields?.email).toMatch(/already/);

    const again = await caught(
      inviteMember(admin, { email: `${TAG}-new1@test.local`, role: "REP" }, { email: box.email }),
    );
    expect(again.code).toBe("VALIDATION");
    expect(again.fields?.email).toMatch(/already has an invitation/);
    expect(box.sent).toHaveLength(0);
  });

  it("saves nothing when the email cannot be sent", async () => {
    const box = mailbox(false);
    const email = `${TAG}-fail@test.local`;
    const err = await caught(inviteMember(admin, { email, role: "REP" }, { email: box.email }));
    expect(err.code).toBe("INTERNAL");
    expect(err.message).toMatch(/couldn't be sent/);
    expect(await db.invite.count({ where: { email } })).toBe(0);
  });
});

describe("listInvites, resendInvite and revokeInvite", () => {
  it("lists pending invites for an admin only, without the token", async () => {
    const rows = await listInvites(admin, NOW);
    expect(rows.map((r) => r.email)).toContain(`${TAG}-new1@test.local`);
    expect(JSON.stringify(rows)).not.toContain("token");
    expect((await caught(listInvites(rep))).code).toBe("FORBIDDEN");
  });

  it("marks an invite past its expiry as expired", async () => {
    const rows = await listInvites(admin, new Date(NOW.getTime() + 8 * DAY));
    expect(rows.find((r) => r.email === `${TAG}-new1@test.local`)?.expired).toBe(true);
  });

  it("sending again issues a new link and a new expiry; the old link stops working", async () => {
    const first = mailbox();
    const email = `${TAG}-again@test.local`;
    const row = await inviteMember(admin, { email, role: "REP" }, { email: first.email, now: NOW });
    const oldToken = first.token();

    const later = new Date(NOW.getTime() + 10 * DAY);
    const second = mailbox();
    const resent = await resendInvite(admin, row.id, { email: second.email, now: later });
    expect(resent.expiresAt.getTime()).toBe(later.getTime() + INVITE_DAYS * DAY);
    expect(second.sent[0]!.to).toBe(email);
    const newToken = second.token();
    expect(newToken).not.toBe(oldToken);

    expect(await getInviteView(oldToken, later)).toBeNull();
    expect(await getInviteView(newToken, later)).toMatchObject({ state: "open", email });
    expect((await audits(row.id)).map((a) => a.action)).toEqual(["CREATE", "UPDATE"]);
    expect((await caught(resendInvite(rep, row.id, { email: second.email }))).code).toBe(
      "FORBIDDEN",
    );
  });

  it("a revoked invite is gone from the list and its link is refused; the revoke is audited", async () => {
    const box = mailbox();
    const email = `${TAG}-revoke@test.local`;
    const row = await inviteMember(admin, { email, role: "REP" }, { email: box.email, now: NOW });
    const token = box.token();
    expect((await caught(revokeInvite(rep, row.id))).code).toBe("FORBIDDEN");

    await revokeInvite(admin, row.id);
    expect((await listInvites(admin, NOW)).map((r) => r.email)).not.toContain(email);
    expect(await getInviteView(token, NOW)).toBeNull();
    const err = await caught(
      acceptInvite(token, { name: "Lombe Tembo", password: "long-enough-1" }, null, NOW),
    );
    expect(err.code).toBe("NOT_FOUND");
    expect(await db.user.count({ where: { email } })).toBe(0);
    expect((await audits(row.id)).map((a) => a.action)).toEqual(["CREATE", "DELETE"]);
    expect((await caught(revokeInvite(admin, row.id))).code).toBe("NOT_FOUND");
  });
});

describe("acceptInvite", () => {
  it("a new person sets a name and password, becomes a member, and the link then stops working", async () => {
    const box = mailbox();
    const email = `${TAG}-join@test.local`;
    const row = await inviteMember(
      admin,
      { email, role: "MARKETING", teamId: "south" },
      { email: box.email, now: NOW },
    );
    const token = box.token();
    expect(await getInviteView(token, NOW)).toMatchObject({
      state: "open",
      email,
      role: "MARKETING",
      organisationName: `${TAG} Kafue Foods`,
      hasAccount: false,
    });

    const bad = await caught(acceptInvite(token, { name: "", password: "short" }, null, NOW));
    expect(bad.code).toBe("VALIDATION");
    expect(bad.fields).toMatchObject({ name: expect.any(String), password: expect.any(String) });
    expect(await db.user.count({ where: { email } })).toBe(0);

    const at = new Date(NOW.getTime() + DAY);
    const result = await acceptInvite(
      token,
      { name: "Lombe Tembo", password: "long-enough-1" },
      null,
      at,
    );
    expect(result).toMatchObject({ organisationId: org.id, email, created: true });

    const user = await db.user.findUniqueOrThrow({
      where: { email },
      include: { memberships: true },
    });
    expect(user.name).toBe("Lombe Tembo");
    expect(user.lastOrganisationId).toBe(org.id);
    expect(await verifyPassword("long-enough-1", user.password)).toBe(true);
    expect(user.memberships).toHaveLength(1);
    expect(user.memberships[0]).toMatchObject({
      organisationId: org.id,
      role: "MARKETING",
      teamId: (await org.db.team.findFirstOrThrow({ where: { name: "south" } })).id,
      active: true,
    });
    const saved = await db.invite.findUniqueOrThrow({ where: { id: row.id } });
    expect(saved.acceptedAt?.getTime()).toBe(at.getTime());

    const log = await audits(row.id);
    expect(log.map((a) => a.action)).toEqual(["CREATE", "UPDATE"]);
    expect(log[1]).toMatchObject({ actorId: user.id, organisationId: org.id });
    expect(JSON.stringify(log[1])).not.toContain("long-enough-1");
    expect(JSON.stringify(log[1])).not.toContain(user.password);

    // Single use.
    expect(await getInviteView(token, at)).toMatchObject({ state: "used" });
    const second = await caught(
      acceptInvite(token, { name: "Someone Else", password: "another-long-1" }, null, at),
    );
    expect(second.code).toBe("CONFLICT");
    expect(second.message).toMatch(/already been used/);
    expect((await listInvites(admin, at)).map((r) => r.email)).not.toContain(email);
  });

  it("an expired link is refused and makes nobody", async () => {
    const box = mailbox();
    const email = `${TAG}-late@test.local`;
    await inviteMember(admin, { email, role: "REP" }, { email: box.email, now: NOW });
    const late = new Date(NOW.getTime() + INVITE_DAYS * DAY + 1000);
    expect(await getInviteView(box.token(), late)).toMatchObject({ state: "expired" });
    const err = await caught(
      acceptInvite(box.token(), { name: "Late Comer", password: "long-enough-1" }, null, late),
    );
    expect(err.code).toBe("CONFLICT");
    expect(err.message).toMatch(/expired/);
    expect(await db.user.count({ where: { email } })).toBe(0);
  });

  it("an unknown or empty token is refused", async () => {
    expect(await getInviteView("not-a-real-token", NOW)).toBeNull();
    expect(await getInviteView("", NOW)).toBeNull();
    const err = await caught(
      acceptInvite("not-a-real-token", { name: "A", password: "long-enough-1" }, null, NOW),
    );
    expect(err.code).toBe("NOT_FOUND");
    // The stored hash is not a key either.
    const any = await db.invite.findFirstOrThrow({ where: { organisationId: org.id } });
    expect(await getInviteView(any.token, NOW)).toBeNull();
  });

  it("an existing account accepts after signing in and keeps its own name and password", async () => {
    const other = await createTestOrg(`${TAG}o`, `${TAG} Other Co`);
    orgs.push(other);
    const person = await other.user("has-account", "ADMIN");
    const before = await db.user.findUniqueOrThrow({ where: { id: person.id } });

    const box = mailbox();
    const row = await inviteMember(
      admin,
      { email: person.email, role: "LEGAL" },
      { email: box.email, now: NOW },
    );
    const token = box.token();
    expect(await getInviteView(token, NOW)).toMatchObject({ state: "open", hasAccount: true });

    // Not signed in: the link alone does not join an existing account, whatever is posted.
    const anonymous = await caught(
      acceptInvite(token, { name: "Hijack", password: "hijack-password-1" }, null, NOW),
    );
    expect(anonymous.code).toBe("UNAUTHENTICATED");
    // Signed in as somebody else.
    const wrong = await caught(acceptInvite(token, {}, { id: rep.id, email: rep.email }, NOW));
    expect(wrong.code).toBe("FORBIDDEN");
    expect(await db.membership.count({ where: { userId: person.id } })).toBe(1);

    const result = await acceptInvite(
      token,
      { name: "Hijack", password: "hijack-password-1" },
      { id: person.id, email: person.email },
      NOW,
    );
    expect(result).toMatchObject({ organisationId: org.id, userId: person.id, created: false });

    const after = await db.user.findUniqueOrThrow({ where: { id: person.id } });
    expect(after.name).toBe(before.name);
    expect(after.password).toBe(before.password);
    const memberships = await db.membership.findMany({ where: { userId: person.id } });
    expect(memberships).toHaveLength(2);
    expect(memberships.find((m) => m.organisationId === org.id)).toMatchObject({
      role: "LEGAL",
      active: true,
    });
    // Their role in the organisation they came from is untouched.
    expect(memberships.find((m) => m.organisationId === other.id)).toMatchObject({
      role: "ADMIN",
    });
    expect((await audits(row.id)).at(-1)).toMatchObject({ action: "UPDATE", actorId: person.id });
  });

  it("an invite to a suspended organisation cannot be opened", async () => {
    const closed = await createTestOrg(`${TAG}c`);
    orgs.push(closed);
    const closedAdmin = await closed.user("admin", "ADMIN");
    const box = mailbox();
    await inviteMember(
      closedAdmin,
      { email: `${TAG}-closed@test.local`, role: "REP" },
      { email: box.email, now: NOW },
    );
    await db.organisation.update({ where: { id: closed.id }, data: { status: "SUSPENDED" } });
    expect(await getInviteView(box.token(), NOW)).toBeNull();
    const err = await caught(
      acceptInvite(box.token(), { name: "A B", password: "long-enough-1" }, null, NOW),
    );
    expect(err.code).toBe("NOT_FOUND");
  });
});

describe("seat limit", () => {
  it("is checked when inviting, when sending again, and again when accepting", async () => {
    const small = await createTestOrg(`${TAG}s`);
    orgs.push(small);
    await db.organisation.update({ where: { id: small.id }, data: { plan: "STARTER" } });
    const boss = await small.user("admin", "ADMIN");
    const person = (n: number) => ({
      name: `Person ${n}`,
      email: `${TAG}-seat${n}@test.local`,
      role: "REP",
      teamId: "",
      password: "long-enough-1",
    });
    // Four of five seats taken.
    const added = [];
    for (let n = 1; n <= 3; n += 1) added.push(await createUser(boss, person(n)));

    // One seat left: two invitations can go out for it.
    const boxA = mailbox();
    const boxB = mailbox();
    const emailA = `${TAG}-seat-a@test.local`;
    const emailB = `${TAG}-seat-b@test.local`;
    await inviteMember(boss, { email: emailA, role: "REP" }, { email: boxA.email, now: NOW });
    const inviteB = await inviteMember(
      boss,
      { email: emailB, role: "REP" },
      { email: boxB.email, now: NOW },
    );

    // The first to accept takes the last seat.
    await acceptInvite(boxA.token(), { name: "First In", password: "long-enough-1" }, null, NOW);

    // The second is refused at accept time: no person, no membership, and the invite stays open.
    const full = await caught(
      acceptInvite(boxB.token(), { name: "Too Late", password: "long-enough-1" }, null, NOW),
    );
    expect(full.code).toBe("CONFLICT");
    // Worded for the invited person, who cannot change the plan.
    expect(full.message).toMatch(/no free seat/);
    expect(await db.user.count({ where: { email: emailB } })).toBe(0);
    expect(await db.membership.count({ where: { organisationId: small.id, active: true } })).toBe(
      5,
    );
    expect(
      (await db.invite.findUniqueOrThrow({ where: { id: inviteB.id } })).acceptedAt,
    ).toBeNull();

    // Full: no new invitation, and no sending again.
    const box = mailbox();
    const refused = await caught(
      inviteMember(boss, { email: `${TAG}-seat-c@test.local`, role: "REP" }, { email: box.email }),
    );
    expect(refused.code).toBe("CONFLICT");
    expect(refused.message).toMatch(/5 users/);
    expect((await caught(resendInvite(boss, inviteB.id, { email: box.email }))).code).toBe(
      "CONFLICT",
    );
    expect(box.sent).toHaveLength(0);

    // A seat is freed: the same link now works.
    await changeUser(boss, added[0]!.id, { active: false });
    await expect(
      acceptInvite(boxB.token(), { name: "Now In", password: "long-enough-1" }, null, NOW),
    ).resolves.toMatchObject({ created: true });
  });
});
