import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { reassignAccounts } from "./mutations";

// Bulk owner change from the accounts list, against a real database.
const TAG = `ra${Date.now().toString(36)}`;
let org: TestOrg;
let rep: SessionUser;
let manager: SessionUser;
let newOwner: SessionUser;
let ids: string[] = [];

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
  newOwner = await org.user("new", "REP", `${TAG}-a`);
  manager = await org.user("mgr", "MANAGER");
  const made = await Promise.all(
    ["Kafue Mills", "Mongu Rice"].map((n) =>
      org.db.account.create({ data: { name: `${TAG} ${n}`, sector: "RETAIL", ownerId: rep.id } }),
    ),
  );
  ids = made.map((a) => a.id);
});

afterAll(async () => {
  await org.remove();
});

describe("reassignAccounts", () => {
  it("lets a manager hand the selected accounts to another member, audited per account", async () => {
    const { changed } = await reassignAccounts(manager, { accountIds: ids, ownerId: newOwner.id });
    expect(changed).toBe(2);
    const now = await org.db.account.findMany({ where: { id: { in: ids } } });
    expect(now.every((a) => a.ownerId === newOwner.id)).toBe(true);
    const audits = await org.db.auditLog.count({
      where: { entity: "Account", entityId: { in: ids }, action: "UPDATE" },
    });
    expect(audits).toBe(2);
  });

  it("changes nothing for accounts that already have that owner", async () => {
    const { changed } = await reassignAccounts(manager, { accountIds: ids, ownerId: newOwner.id });
    expect(changed).toBe(0);
  });

  it("refuses a rep", async () => {
    const err = await caught(reassignAccounts(rep, { accountIds: ids, ownerId: rep.id }));
    expect(err.code).toBe("FORBIDDEN");
  });

  it("refuses an id the user cannot see, without changing the others", async () => {
    const err = await caught(
      reassignAccounts(manager, { accountIds: [...ids, "missing-account"], ownerId: rep.id }),
    );
    expect(err.code).toBe("NOT_FOUND");
    const now = await org.db.account.findMany({ where: { id: { in: ids } } });
    expect(now.every((a) => a.ownerId === newOwner.id)).toBe(true);
  });

  it("refuses an empty selection", async () => {
    const err = await caught(reassignAccounts(manager, { accountIds: [], ownerId: rep.id }));
    expect(err.code).toBe("VALIDATION");
  });
});
