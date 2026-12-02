import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { userFromApiKey } from "@/lib/api-auth";
import { hashApiKey } from "@/lib/api-key";
import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import type { AppError } from "@/lib/errors";

import { createApiKey, revokeApiKey } from "./mutations";
import { listApiKeys } from "./queries";

// E8-03 against a real database.
const TAG = `ak${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
let admin: SessionUser;
let rep: SessionUser;

beforeAll(async () => {
  const mk = async (s: string, role: SessionUser["role"]) => {
    const u = await db.user.create({
      data: {
        email: `${TAG}-${s}@test.local`,
        name: `${TAG} ${s}`,
        password: "x",
        role,
        teamId: `${TAG}-t`,
      },
    });
    return { id: u.id, email: u.email, name: u.name, role: u.role, teamId: u.teamId };
  };
  admin = await mk("admin", "ADMIN");
  rep = await mk("rep", "REP");
});

afterAll(async () => {
  const ids = [admin.id, rep.id];
  await db.apiKey.deleteMany({ where: { userId: { in: ids } } });
  await db.auditLog.deleteMany({ where: { actorId: { in: ids } } });
  await db.user.deleteMany({ where: { id: { in: ids } } });
});

const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;

describe("createApiKey", () => {
  it("returns the full key once and stores only its hash, audited without either", async () => {
    const { key, apiKey } = await createApiKey(admin, { name: "ERP sync", userId: rep.id });
    expect(key).toMatch(/^bcrm_/);
    const saved = await db.apiKey.findUniqueOrThrow({ where: { id: apiKey.id } });
    expect(saved.hash).toBe(hashApiKey(key));
    expect(saved.userId).toBe(rep.id);
    const listed = (await listApiKeys(admin)).find((k) => k.id === apiKey.id);
    expect(listed).toMatchObject({ name: "ERP sync", owner: `${TAG} rep`, lastUsed: null });
    expect(JSON.stringify(listed)).not.toContain(saved.hash);
    const audit = await db.auditLog.findFirst({
      where: { entity: "ApiKey", entityId: apiKey.id, action: "CREATE" },
    });
    expect(audit?.actorId).toBe(admin.id);
    expect(JSON.stringify(audit?.after)).not.toContain(saved.hash);
    expect(JSON.stringify(audit?.after)).not.toContain(key);
  });

  it("needs a name, and is for admins only", async () => {
    expect((await caught(createApiKey(admin, { name: "" }))).fields?.name).toBe(
      'Name the key, like "ERP sync".',
    );
    expect((await caught(createApiKey(rep, { name: "Mine" }))).code).toBe("FORBIDDEN");
  });
});

describe("userFromApiKey", () => {
  it("signs in as the key's owner, with their role and team, and records when it was used", async () => {
    const { key, apiKey } = await createApiKey(admin, { name: "Telephony", userId: rep.id });
    const user = await userFromApiKey(key);
    expect(user).toMatchObject({ id: rep.id, role: "REP", teamId: `${TAG}-t` });
    const saved = await db.apiKey.findUniqueOrThrow({ where: { id: apiKey.id } });
    expect(saved.lastUsed).toBeInstanceOf(Date);
  });

  it("refuses an unknown key, a revoked key and a deactivated owner's key", async () => {
    expect(await userFromApiKey("bcrm_not-a-real-key")).toBeNull();
    const revoked = await createApiKey(admin, { name: "Old", userId: rep.id });
    await revokeApiKey(admin, revoked.apiKey.id);
    expect(await userFromApiKey(revoked.key)).toBeNull();
    expect(
      await db.auditLog.count({
        where: { entity: "ApiKey", entityId: revoked.apiKey.id, action: "DELETE" },
      }),
    ).toBe(1);

    const owned = await createApiKey(admin, { name: "Owner leaves", userId: rep.id });
    await db.user.update({ where: { id: rep.id }, data: { active: false } });
    expect(await userFromApiKey(owned.key)).toBeNull();
    await db.user.update({ where: { id: rep.id }, data: { active: true } });
  });
});
