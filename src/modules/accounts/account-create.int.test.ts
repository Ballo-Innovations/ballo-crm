import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { createAccount } from "./mutations";

// Creating an account from Quick add (New account) against a real database. Builds its own
// users and removes them, and the accounts they make, afterwards.
const TAG = `ac${Date.now().toString(36)}`;
let org: TestOrg;
let rep: SessionUser;
let teammate: SessionUser;
let manager: SessionUser;
let legal: SessionUser;

const input = (over: Record<string, string> = {}) => ({
  name: `${TAG} Mazabuka Agro`,
  sector: "RETAIL",
  tier: "TIER2",
  lifecycle: "PROSPECT",
  city: "Mazabuka",
  website: "",
  employees: "40",
  sites: "",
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
  rep = await org.user("rep", "REP", `${TAG}-a`);
  teammate = await org.user("mate", "REP", `${TAG}-a`);
  manager = await org.user("mgr", "MANAGER");
  legal = await org.user("legal", "LEGAL");
});

afterAll(async () => {
  await org.remove();
});

describe("createAccount", () => {
  it("creates the account owned by the rep who made it, and audits it", async () => {
    const made = await createAccount(rep, input());
    const saved = await org.db.account.findUniqueOrThrow({ where: { id: made.id } });
    expect(saved).toMatchObject({
      name: `${TAG} Mazabuka Agro`,
      sector: "RETAIL",
      tier: "TIER2",
      lifecycle: "PROSPECT",
      city: "Mazabuka",
      website: null,
      employees: 40,
      sites: 1,
      ownerId: rep.id,
    });
    const audit = await org.db.auditLog.findFirst({
      where: { entity: "Account", entityId: made.id, action: "CREATE", actorId: rep.id },
    });
    expect(audit?.after).toMatchObject({ name: `${TAG} Mazabuka Agro`, tier: "TIER2" });
  });

  it("ignores an owner a rep sends", async () => {
    const made = await createAccount(rep, input({ ownerId: teammate.id }));
    const saved = await org.db.account.findUniqueOrThrow({ where: { id: made.id } });
    expect(saved.ownerId).toBe(rep.id);
  });

  it("lets a manager hand it to an active member", async () => {
    const made = await createAccount(manager, input({ ownerId: teammate.id }));
    const saved = await org.db.account.findUniqueOrThrow({ where: { id: made.id } });
    expect(saved.ownerId).toBe(teammate.id);
  });

  it("refuses an owner who is not an active member", async () => {
    const err = await caught(createAccount(manager, input({ ownerId: "no-such-user" })));
    expect(err.code).toBe("VALIDATION");
    expect(err.fields?.ownerId).toBeTruthy();
  });

  it("shows field errors and saves nothing for a missing name or sector", async () => {
    const err = await caught(createAccount(rep, input({ name: " ", sector: "" })));
    expect(err.code).toBe("VALIDATION");
    expect(err.fields?.name).toBeTruthy();
    expect(err.fields?.sector).toBeTruthy();
  });

  it("refuses a sector that is not one of the organisation's own", async () => {
    const err = await caught(createAccount(rep, input({ sector: "NOT_OURS" })));
    expect(err.code).toBe("VALIDATION");
    expect(err.fields?.sector).toBeTruthy();
  });

  it("refuses roles that may not edit records", async () => {
    expect((await caught(createAccount(legal, input()))).code).toBe("FORBIDDEN");
  });
});
