import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { createOpportunity } from "./mutations";
import { getOpportunity, listAccountOptions } from "./queries";

// E1-05: the drawer's data, against a real database.
const TAG = `dr${Date.now().toString(36)}`;
let org: TestOrg;
let rep: SessionUser;
let otherTeam: SessionUser;
let accountId: string;
let oppId: string;

beforeAll(async () => {
  org = await createTestOrg(TAG);
  rep = await org.user("rep", "REP", `${TAG}-a`);
  otherTeam = await org.user("other", "REP", `${TAG}-b`);
  accountId = (
    await org.db.account.create({
      data: { name: `${TAG} Kafue Foods`, sector: "RETAIL", ownerId: rep.id },
    })
  ).id;
  await org.db.account.create({
    data: { name: `${TAG} Far Away`, sector: "RETAIL", ownerId: otherTeam.id },
  });
  const opp = await org.db.opportunity.create({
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
  const contact = await org.db.contact.create({
    data: { accountId, firstName: "Ruth", lastName: "Phiri", title: "CFO" },
  });
  await org.db.committeeMember.create({
    data: { opportunityId: oppId, contactId: contact.id, role: "ECONOMIC_BUYER", engaged: true },
  });
  const at = (d: string) => new Date(`2026-11-${d}T09:00:00Z`);
  await org.db.engagementEvent.createMany({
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

afterAll(() => org.remove());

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
    const names = (await listAccountOptions(rep)).map((a) => a.name);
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

describe("deals that count something other than money (E21-02)", () => {
  it("stores the typed count as it is, not as minor units", async () => {
    await org.db.organisation.update({
      where: { id: org.id },
      data: { goalUnitOne: "Member", goalUnitMany: "Members" },
    });
    try {
      const o = await createOpportunity(rep, {
        accountId,
        name: `${TAG} Members drive`,
        amount: "40",
        closeDate: "2027-02-28",
        stage: "PROPOSE",
      });
      expect(o).toMatchObject({ amount: 40, weightedValue: 20 });
    } finally {
      await org.db.organisation.update({
        where: { id: org.id },
        data: { goalUnitOne: null, goalUnitMany: null },
      });
    }
  });
});
