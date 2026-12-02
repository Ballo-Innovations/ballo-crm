import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { addCommitteeMember, removeCommitteeMember, updateCommitteeMember } from "./mutations";
import { getAbmAccount, getCommitteeView, listStrategicAccounts } from "./queries";
import { parseAbmParams } from "./service";

// ADR-005: one organisation never sees or changes another's strategic accounts, committees or
// plans. Two organisations hold the same kind of data; the user of A is an ADMIN, so no role
// filter is what hides B's rows.
const TAG = `bi${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

type World = {
  org: TestOrg;
  admin: SessionUser;
  accountId: string;
  contactId: string;
  spareContactId: string;
  oppId: string;
  memberId: string;
};
let a: World;
let b: World;

async function world(suffix: string): Promise<World> {
  const org = await createTestOrg(`${TAG}${suffix}`);
  const admin = await org.user("admin", "ADMIN");
  const account = await org.db.account.create({
    data: { name: `${TAG} Zambezi Bank`, sector: "BANKING", tier: "TIER1", ownerId: admin.id },
  });
  const contact = (firstName: string) =>
    org.db.contact.create({ data: { accountId: account.id, firstName, lastName: TAG } });
  const ruth = await contact("Ruth");
  const peter = await contact("Peter");
  const opp = await org.db.opportunity.create({
    data: {
      accountId: account.id,
      name: `${TAG} Racks`,
      amount: 100_000_00,
      stage: "NEGOTIATE",
      ownerId: admin.id,
      closeDate: new Date("2027-01-31"),
    },
  });
  const member = await org.db.committeeMember.create({
    data: { opportunityId: opp.id, contactId: ruth.id, role: "ECONOMIC_BUYER", engaged: true },
  });
  await org.db.accountPlan.create({
    data: {
      accountId: account.id,
      objectives: "Grow colocation",
      strategy: "Land the CFO",
      playbook: [],
    },
  });
  return {
    org,
    admin,
    accountId: account.id,
    contactId: ruth.id,
    spareContactId: peter.id,
    oppId: opp.id,
    memberId: member.id,
  };
}

/** Everything B holds, read on the platform client by organisation, to compare before and after. */
async function snapshot(organisationId: string) {
  const where = { organisationId };
  const orderBy = { id: "asc" } as const;
  return {
    accounts: await db.account.findMany({ where, orderBy }),
    opportunities: await db.opportunity.findMany({ where, orderBy }),
    members: await db.committeeMember.findMany({ where, orderBy }),
    plans: await db.accountPlan.findMany({ where, orderBy }),
    audit: await db.auditLog.count({ where }),
  };
}

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    if (e instanceof AppError) return e.code;
    throw e;
  }
  return "NO_ERROR";
}

let before: Awaited<ReturnType<typeof snapshot>>;

beforeAll(async () => {
  a = await world("a");
  b = await world("b");
  before = await snapshot(b.org.id);
});

afterAll(async () => {
  await a?.org.remove();
  await b?.org.remove();
});

describe("abm queries across organisations", () => {
  it("lists only the caller's organisation's strategic accounts", async () => {
    const r = await listStrategicAccounts(a.admin, parseAbmParams({}));
    expect(r.rows.map((x) => x.id)).toEqual([a.accountId]);
    expect(r).toMatchObject({ total: 1, grandTotal: 1 });
  });

  it("answers null for another organisation's account or committee by id", async () => {
    expect(await getAbmAccount(a.admin, b.accountId)).toBeNull();
    expect(await getCommitteeView(a.admin, b.oppId)).toBeNull();
    // and the same ids are there for their own organisation
    expect(await getAbmAccount(b.admin, b.accountId)).not.toBeNull();
    expect((await getCommitteeView(b.admin, b.oppId))?.members).toHaveLength(1);
  });
});

describe("abm writes across organisations", () => {
  it("answers NOT_FOUND when adding to another organisation's committee", async () => {
    expect(
      await code(
        addCommitteeMember(a.admin, b.oppId, { contactId: b.spareContactId, role: "CHAMPION" }),
      ),
    ).toBe("NOT_FOUND");
    expect(
      await code(
        addCommitteeMember(a.admin, b.oppId, { contactId: a.spareContactId, role: "CHAMPION" }),
      ),
    ).toBe("NOT_FOUND");
  });

  it("does not put another organisation's contact on the caller's own committee", async () => {
    expect(
      await code(
        addCommitteeMember(a.admin, a.oppId, { contactId: b.spareContactId, role: "CHAMPION" }),
      ),
    ).toBe("VALIDATION");
    expect((await getCommitteeView(a.admin, a.oppId))?.members).toHaveLength(1);
  });

  it("answers NOT_FOUND when changing or removing another organisation's member", async () => {
    expect(
      await code(updateCommitteeMember(a.admin, b.memberId, { role: "USER", engaged: "false" })),
    ).toBe("NOT_FOUND");
    expect(await code(removeCommitteeMember(a.admin, b.memberId))).toBe("NOT_FOUND");
  });

  it("leaves the other organisation's rows unchanged", async () => {
    expect(await snapshot(b.org.id)).toEqual(before);
  });
});
