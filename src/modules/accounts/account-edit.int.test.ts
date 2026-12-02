import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { updateAccount } from "./mutations";

// Editing an account (first-run audit) against a real database. Builds its own users and
// account (CI's database is empty) and removes them afterwards.
const TAG = `ae${Date.now().toString(36)}`;
let org: TestOrg;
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
  org = await createTestOrg(TAG);
  owner = await org.user("owner", "REP", `${TAG}-a`);
  teammate = await org.user("mate", "REP", `${TAG}-a`);
  otherTeam = await org.user("other", "REP", `${TAG}-b`);
  manager = await org.user("mgr", "MANAGER");
  const account = await org.db.account.create({
    data: { name: `${TAG} Chirundu Freight`, sector: "MINING", ownerId: owner.id },
  });
  accountId = account.id;
});

afterAll(async () => {
  await org.remove();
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
    const audit = await org.db.auditLog.findFirst({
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
    const gone = await org.user("gone", "REP");
    await db.membership.update({
      where: { userId_organisationId: { userId: gone.id, organisationId: org.id } },
      data: { active: false },
    });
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
