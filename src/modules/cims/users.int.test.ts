import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import type { AppError } from "@/lib/errors";
import { verifyPassword } from "@/lib/password";
import { tenantDb } from "@/lib/tenant-db";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { changeUser, createUser } from "./mutations";
import { listUsers } from "./queries";

// E8-01 against a real database.
const TAG = `us${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
let org: TestOrg;
let admin: SessionUser;
let rep: SessionUser;

beforeAll(async () => {
  org = await createTestOrg(TAG);
  admin = await org.user("admin", "ADMIN");
  rep = await org.user("rep", "REP");
});

afterAll(async () => {
  await org.remove();
});

const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;

describe("createUser", () => {
  it("creates an active user with a hashed password, and audits it without the password", async () => {
    const u = await createUser(admin, {
      name: "Lombe Tembo",
      email: `${TAG}-lombe@test.local`,
      role: "REP",
      teamId: "lusaka",
      password: "long-enough-1",
    });
    // A typed team name becomes a team of the organisation (E18-02), and the person is in it.
    expect(u).toMatchObject({ role: "REP", active: true, team: "lusaka" });
    const team = await tenantDb(admin.organisationId).team.findFirstOrThrow({
      where: { name: "lusaka" },
    });
    expect(u.teamId).toBe(team.id);
    const saved = await db.user.findUniqueOrThrow({ where: { id: u.id } });
    expect(saved.password).not.toBe("long-enough-1");
    expect(await verifyPassword("long-enough-1", saved.password)).toBe(true);
    const audit = await org.db.auditLog.findFirst({
      where: { entity: "User", entityId: u.id, action: "CREATE" },
    });
    expect(audit?.actorId).toBe(admin.id);
    expect(JSON.stringify(audit?.after)).not.toContain("password");
  });

  it("refuses an email that is taken", async () => {
    const err = await caught(
      createUser(admin, { name: "Dup", email: rep.email, role: "REP", password: "long-enough-1" }),
    );
    expect(err.fields?.email).toBe("Someone already uses this email.");
  });

  it("is for admins only", async () => {
    const err = await caught(
      createUser(rep, {
        name: "X",
        email: `${TAG}-x@test.local`,
        role: "REP",
        password: "long-enough-1",
      }),
    );
    expect(err.code).toBe("FORBIDDEN");
  });
});

describe("changeUser", () => {
  it("changes a role and deactivates, each audited", async () => {
    const u = await createUser(admin, {
      name: "Temp",
      email: `${TAG}-t@test.local`,
      role: "REP",
      password: "long-enough-1",
    });
    expect((await changeUser(admin, u.id, { role: "MANAGER" })).role).toBe("MANAGER");
    expect((await changeUser(admin, u.id, { active: "false" })).active).toBe(false);
    const audits = await org.db.auditLog.findMany({
      where: { entity: "User", entityId: u.id, action: "UPDATE" },
    });
    expect(audits.map((a) => a.after)).toEqual(
      expect.arrayContaining([{ role: "MANAGER" }, { active: false }]),
    );
  });

  it("is for admins only", async () => {
    expect((await caught(changeUser(rep, rep.id, { role: "ADMIN" }))).code).toBe("FORBIDDEN");
  });
});

describe("listUsers", () => {
  it("lists users with role and active status, for admins only", async () => {
    const rows = await listUsers(admin);
    const mine = rows.find((r) => r.id === rep.id);
    expect(mine).toMatchObject({ role: "REP", active: true, name: `${TAG} rep` });
    expect((await caught(listUsers(rep))).code).toBe("FORBIDDEN");
  });
});
