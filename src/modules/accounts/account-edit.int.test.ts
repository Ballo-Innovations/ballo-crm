import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";

import { updateAccount } from "./mutations";

// Editing an account (first-run audit) against a real database. Builds its own users and
// account (CI's database is empty) and removes them afterwards.
const TAG = `ae${Date.now().toString(36)}`;
const userIds: string[] = [];
let owner: SessionUser;
let otherTeam: SessionUser;
let manager: SessionUser;
let teammate: SessionUser;
let accountId = "";

const input = (over: Record<string, string> = {}) => ({
  name: `${TAG} Chirundu Freight`,
  sector: "RETAIL",
  tier: "TIER1",
  lifecycle: "ACTIVE",
  city: "Chirundu",
  website: "",
  employees: "80",
  sites: "2",
  ...over,
});

async function caught(p: Promise<unknown>): Promise<AppError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof AppError) return e;
    throw e;
  }
  throw new Error("expected an AppError");
}

beforeAll(async () => {
  const mk = async (s: string, role: SessionUser["role"], teamId: string | null, active = true) => {
    const u = await db.user.create({
      data: {
        email: `${TAG}-${s}@test.local`,
        name: `User ${s}`,
        password: "x",
        role,
        teamId,
        active,
      },
    });
    userIds.push(u.id);
    return { id: u.id, email: u.email, name: u.name, role: u.role, teamId: u.teamId };
  };
  owner = await mk("owner", "REP", `${TAG}-a`);
  teammate = await mk("mate", "REP", `${TAG}-a`);
  otherTeam = await mk("other", "REP", `${TAG}-b`);
  manager = await mk("mgr", "MANAGER", null);
  const account = await db.account.create({
    data: { name: `${TAG} Chirundu Freight`, sector: "MINING", ownerId: owner.id },
  });
  accountId = account.id;
});

afterAll(async () => {
  await db.auditLog.deleteMany({ where: { actorId: { in: userIds } } });
  await db.account.deleteMany({ where: { name: { startsWith: TAG } } });
  await db.user.deleteMany({ where: { id: { in: userIds } } });
});

describe("updateAccount", () => {
  it("lets the owner change the details, making it a Tier 1 account, and audits it", async () => {
    const saved = await updateAccount(owner, accountId, input());
    expect(saved).toMatchObject({
      sector: "RETAIL",
      tier: "TIER1",
      lifecycle: "ACTIVE",
      city: "Chirundu",
      website: null,
      employees: 80,
      sites: 2,
      ownerId: owner.id,
    });
    const audit = await db.auditLog.findFirst({
      where: { entity: "Account", entityId: accountId, action: "UPDATE", actorId: owner.id },
    });
    expect(audit?.before).toMatchObject({ sector: "MINING", tier: "TIER3" });
    expect(audit?.after).toMatchObject({ sector: "RETAIL", tier: "TIER1" });
  });

  it("ignores an owner a rep sends", async () => {
    const saved = await updateAccount(owner, accountId, input({ ownerId: teammate.id }));
    expect(saved.ownerId).toBe(owner.id);
  });

  it("lets a manager hand the account to another rep, but not to an inactive user", async () => {
    const saved = await updateAccount(manager, accountId, input({ ownerId: teammate.id }));
    expect(saved.ownerId).toBe(teammate.id);
    const gone = await db.user.create({
      data: {
        email: `${TAG}-gone@test.local`,
        name: "Gone",
        password: "x",
        role: "REP",
        active: false,
      },
    });
    userIds.push(gone.id);
    const err = await caught(updateAccount(manager, accountId, input({ ownerId: gone.id })));
    expect(err.code).toBe("VALIDATION");
    expect(err.fields?.ownerId).toBeTruthy();
  });

  it("hides the account from another team and refuses bad input field by field", async () => {
    expect((await caught(updateAccount(otherTeam, accountId, input()))).code).toBe("NOT_FOUND");
    const bad = await caught(updateAccount(manager, accountId, input({ name: "", tier: "TIER9" })));
    expect(bad.code).toBe("VALIDATION");
    expect(Object.keys(bad.fields ?? {}).sort()).toEqual(["name", "tier"]);
  });
});
