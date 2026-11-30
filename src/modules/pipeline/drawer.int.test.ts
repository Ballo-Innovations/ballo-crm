import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";

import { createOpportunity } from "./mutations";
import { getOpportunity, listAccountOptions } from "./queries";

// E1-05: the drawer's data, against a real database.
const TAG = `dr${Date.now().toString(36)}`;
const userIds: string[] = [];
let rep: SessionUser;
let otherTeam: SessionUser;
let accountId: string;
let oppId: string;

beforeAll(async () => {
  const mk = async (s: string, teamId: string) => {
    const u = await db.user.create({
      data: {
        email: `${TAG}-${s}@test.local`,
        name: `${TAG} ${s}`,
        password: "x",
        role: "REP",
        teamId,
      },
    });
    userIds.push(u.id);
    return { id: u.id, email: u.email, name: u.name, role: u.role, teamId: u.teamId };
  };
  rep = await mk("rep", `${TAG}-a`);
  otherTeam = await mk("other", `${TAG}-b`);
  accountId = (
    await db.account.create({
      data: { name: `${TAG} Kafue Foods`, sector: "RETAIL", ownerId: rep.id },
    })
  ).id;
  await db.account.create({
    data: { name: `${TAG} Far Away`, sector: "RETAIL", ownerId: otherTeam.id },
  });
  const opp = await db.opportunity.create({
    data: {
      name: `${TAG} Racks`,
      accountId,
      ownerId: rep.id,
      amount: 100_000_00,
      closeDate: new Date("2027-01-31"),
      productCodes: ["COLO"],
    },
  });
  oppId = opp.id;
  const contact = await db.contact.create({
    data: { accountId, firstName: "Ruth", lastName: "Phiri", title: "CFO" },
  });
  await db.committeeMember.create({
    data: { opportunityId: oppId, contactId: contact.id, role: "ECONOMIC_BUYER", engaged: true },
  });
  const at = (d: string) => new Date(`2026-11-${d}T09:00:00Z`);
  await db.engagementEvent.createMany({
    data: [
      {
        accountId,
        opportunityId: oppId,
        type: "MEETING",
        title: `${TAG} Kick-off`,
        occurredAt: at("10"),
      },
      { accountId, opportunityId: oppId, type: "DEMO", title: `${TAG} Demo`, occurredAt: at("20") },
      { accountId, type: "NOTE", title: `${TAG} Account only`, occurredAt: at("25") },
    ],
  });
});

afterAll(async () => {
  await db.engagementEvent.deleteMany({ where: { title: { startsWith: TAG } } });
  await db.committeeMember.deleteMany({ where: { opportunity: { name: { startsWith: TAG } } } });
  await db.auditLog.deleteMany({ where: { actorId: { in: userIds } } });
  await db.opportunity.deleteMany({ where: { name: { startsWith: TAG } } });
  await db.contact.deleteMany({ where: { accountId } });
  await db.account.deleteMany({ where: { name: { startsWith: TAG } } });
  await db.user.deleteMany({ where: { id: { in: userIds } } });
});

describe("getOpportunity", () => {
  it("returns the summary, owner, committee and the deal's own activity, newest first", async () => {
    const o = await getOpportunity(rep, oppId);
    expect(o).toMatchObject({
      name: `${TAG} Racks`,
      account: { id: accountId, name: `${TAG} Kafue Foods` },
      owner: `${TAG} rep`,
      amount: 100_000_00,
      productCodes: ["COLO"],
      stage: "QUALIFY",
    });
    expect(o?.committee).toEqual([
      {
        id: expect.any(String),
        name: "Ruth Phiri",
        title: "CFO",
        role: "ECONOMIC_BUYER",
        engaged: true,
      },
    ]);
    expect(o?.events.map((e) => e.title)).toEqual([`${TAG} Demo`, `${TAG} Kick-off`]);
  });

  it("is null for another team, or an id that does not exist", async () => {
    expect(await getOpportunity(otherTeam, oppId)).toBeNull();
    expect(await getOpportunity(rep, "nope")).toBeNull();
  });
});

describe("listAccountOptions", () => {
  it("offers only the accounts the user can see, by name", async () => {
    const names = (await listAccountOptions(rep))
      .map((a) => a.name)
      .filter((n) => n.startsWith(TAG));
    expect(names).toEqual([`${TAG} Kafue Foods`]);
  });
});

describe("createOpportunity with a stage preset", () => {
  it("starts the deal in that column, weighted for it", async () => {
    const o = await createOpportunity(rep, {
      accountId,
      name: `${TAG} Fibre`,
      amount: "1,000,000",
      closeDate: "2027-02-28",
      stage: "PROPOSE",
    });
    expect(o).toMatchObject({ stage: "PROPOSE", weightedValue: 50_000_000 });
  });

  it("refuses a closed stage", async () => {
    const err = await createOpportunity(rep, {
      accountId,
      name: `${TAG} Nope`,
      amount: "1",
      closeDate: "2027-02-28",
      stage: "CLOSED_WON",
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).fields?.stage).toBe("Pick an open stage.");
  });
});
