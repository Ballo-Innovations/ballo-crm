import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";

import { addCommitteeMember, removeCommitteeMember, updateCommitteeMember } from "./mutations";
import { getCommitteeView } from "./queries";

// E3-02: buying committee CRUD per opportunity, role and engaged flag, audited; the deal's owner
// (REP) or a manager may change it, others may not. Coverage is reported for scoring.
const TAG = `cm${Date.now().toString(36)}`;
const userIds: string[] = [];
let owner: SessionUser;
let otherRep: SessionUser;
let manager: SessionUser;
let marketing: SessionUser;
let accountId = "";
let otherAccountId = "";
let oppId = "";
let ruthId = "";
let peterId = "";
let strangerId = "";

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
  const mk = async (suffix: string, role: SessionUser["role"], teamId: string | null) => {
    const u = await db.user.create({
      data: {
        email: `${TAG}-${suffix}@test.local`,
        name: `${TAG} ${suffix}`,
        password: "x",
        role,
        teamId,
      },
    });
    userIds.push(u.id);
    return { id: u.id, email: u.email, name: u.name, role: u.role, teamId: u.teamId };
  };
  owner = await mk("owner", "REP", `${TAG}-a`);
  otherRep = await mk("other", "REP", `${TAG}-a`);
  manager = await mk("manager", "MANAGER", null);
  marketing = await mk("mkt", "MARKETING", null);

  const account = await db.account.create({
    data: { name: `${TAG} Kafue Foods`, sector: "RETAIL", tier: "TIER1", ownerId: owner.id },
  });
  accountId = account.id;
  const other = await db.account.create({
    data: { name: `${TAG} Other Co`, sector: "RETAIL", ownerId: owner.id },
  });
  otherAccountId = other.id;
  const opp = await db.opportunity.create({
    data: {
      accountId,
      name: `${TAG} Racks`,
      amount: 100_000_00,
      stage: "NEGOTIATE",
      ownerId: owner.id,
      closeDate: new Date("2027-01-31"),
    },
  });
  oppId = opp.id;
  const contact = (accId: string, firstName: string, title: string) =>
    db.contact.create({ data: { accountId: accId, firstName, lastName: TAG, title } });
  ruthId = (await contact(accountId, "Ruth", "CFO")).id;
  peterId = (await contact(accountId, "Peter", "CTO")).id;
  strangerId = (await contact(otherAccountId, "Stranger", "CEO")).id;
});

afterAll(async () => {
  await db.committeeMember.deleteMany({ where: { opportunityId: oppId } });
  await db.auditLog.deleteMany({ where: { actorId: { in: userIds } } });
  await db.opportunity.deleteMany({ where: { id: oppId } });
  await db.account.deleteMany({ where: { id: { in: [accountId, otherAccountId] } } });
  await db.user.deleteMany({ where: { id: { in: userIds } } });
});

describe("addCommitteeMember", () => {
  it("adds a contact with a role and engaged flag, audits it, and coverage follows", async () => {
    const m = await addCommitteeMember(owner, oppId, {
      contactId: ruthId,
      role: "ECONOMIC_BUYER",
      engaged: "true",
    });
    expect(m).toMatchObject({
      opportunityId: oppId,
      contactId: ruthId,
      role: "ECONOMIC_BUYER",
      engaged: true,
    });
    const audit = await db.auditLog.findFirst({
      where: { entity: "CommitteeMember", entityId: m.id, action: "CREATE" },
    });
    expect(audit?.actorId).toBe(owner.id);

    await addCommitteeMember(manager, oppId, {
      contactId: peterId,
      role: "CHAMPION",
      engaged: "false",
    });
    const view = await getCommitteeView(owner, oppId);
    expect(view?.members.map((x) => [x.name, x.role, x.engaged]).sort()).toEqual([
      [`Peter ${TAG}`, "CHAMPION", false],
      [`Ruth ${TAG}`, "ECONOMIC_BUYER", true],
    ]);
    // Spec worked example: economic buyer + champion, no technical buyer = 0.7.
    expect(view?.coverage).toBe(0.7);
    expect(view?.canEdit).toBe(true);
    expect(view?.contacts).toHaveLength(2);
  });

  it("rejects a contact twice, a contact of another account, or a bad role", async () => {
    expect(
      (await caught(addCommitteeMember(owner, oppId, { contactId: ruthId, role: "CHAMPION" })))
        .code,
    ).toBe("CONFLICT");
    const foreign = await caught(
      addCommitteeMember(owner, oppId, { contactId: strangerId, role: "CHAMPION" }),
    );
    expect(foreign.code).toBe("VALIDATION");
    expect(foreign.fields?.contactId).toBeDefined();
    const bad = await caught(
      addCommitteeMember(owner, oppId, { contactId: peterId, role: "BOSS" }),
    );
    expect(bad.code).toBe("VALIDATION");
    expect(bad.fields?.role).toBe("Pick a role.");
  });

  it("is forbidden for another rep and for marketing, and NOT_FOUND for an unknown deal", async () => {
    expect(
      (await caught(addCommitteeMember(otherRep, oppId, { contactId: peterId, role: "USER" })))
        .code,
    ).toBe("FORBIDDEN");
    expect(
      (await caught(addCommitteeMember(marketing, oppId, { contactId: peterId, role: "USER" })))
        .code,
    ).toBe("FORBIDDEN");
    expect(
      (await caught(addCommitteeMember(manager, "nope", { contactId: peterId, role: "USER" })))
        .code,
    ).toBe("NOT_FOUND");
    expect((await getCommitteeView(otherRep, oppId))?.canEdit).toBe(false);
  });
});

describe("updateCommitteeMember / removeCommitteeMember", () => {
  it("changes role and engaged flag with an audited diff, then removes the member", async () => {
    const peter = await db.committeeMember.findFirstOrThrow({
      where: { opportunityId: oppId, contactId: peterId },
    });
    const updated = await updateCommitteeMember(owner, peter.id, {
      role: "TECHNICAL_BUYER",
      engaged: "on",
    });
    expect(updated).toMatchObject({ role: "TECHNICAL_BUYER", engaged: true });
    const audit = await db.auditLog.findFirst({
      where: { entity: "CommitteeMember", entityId: peter.id, action: "UPDATE" },
    });
    expect(audit?.before).toMatchObject({ role: "CHAMPION", engaged: false });
    expect(audit?.after).toMatchObject({ role: "TECHNICAL_BUYER", engaged: true });
    expect((await getCommitteeView(owner, oppId))?.coverage).toBe(0.6);

    expect((await caught(removeCommitteeMember(otherRep, peter.id))).code).toBe("FORBIDDEN");
    await removeCommitteeMember(manager, peter.id);
    expect(await db.committeeMember.findUnique({ where: { id: peter.id } })).toBeNull();
    expect(await db.contact.findUnique({ where: { id: peterId } })).not.toBeNull();
    const removed = await db.auditLog.findFirst({
      where: { entity: "CommitteeMember", entityId: peter.id, action: "DELETE" },
    });
    expect(removed?.actorId).toBe(manager.id);
    expect((await caught(updateCommitteeMember(owner, peter.id, { role: "USER" }))).code).toBe(
      "NOT_FOUND",
    );
  });
});
