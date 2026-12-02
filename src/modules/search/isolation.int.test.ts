import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { searchRecords } from "./queries";

// ADR-005: search never returns another organisation's accounts, contacts, deals or contracts,
// even to an admin and even when both organisations hold records with the same names.
const TAG = `si${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
let orgA: TestOrg;
let orgB: TestOrg;
let adminA: SessionUser;
let managerA: SessionUser;
let adminB: SessionUser;
const ids: Record<"a" | "b", string[]> = { a: [], b: [] };

async function seed(org: TestOrg, owner: SessionUser, only: string) {
  const made: string[] = [];
  const template = await org.db.contractTemplate.create({
    data: { name: `${TAG} MSA`, body: "x" },
  });
  const account = await org.db.account.create({
    data: { name: `${TAG} Shared Mills ${only}`, sector: "RETAIL", ownerId: owner.id },
  });
  made.push(account.id);
  made.push(
    (
      await org.db.contact.create({
        data: {
          accountId: account.id,
          firstName: `${TAG}`,
          lastName: `Sharedson ${only}`,
          email: `${TAG}.shared@mills.example`,
        },
      })
    ).id,
  );
  made.push(
    (
      await org.db.opportunity.create({
        data: {
          name: `${TAG} Shared Racks ${only}`,
          accountId: account.id,
          ownerId: owner.id,
          amount: 100_00,
          closeDate: new Date("2027-01-31"),
        },
      })
    ).id,
  );
  made.push(
    (
      await org.db.contract.create({
        data: {
          accountId: account.id,
          templateId: template.id,
          title: `${TAG} Shared MSA ${only}`,
          annualValue: 100_00,
          startDate: new Date("2027-01-01"),
          endDate: new Date("2028-01-01"),
          mergeData: {},
        },
      })
    ).id,
  );
  return made;
}

beforeAll(async () => {
  orgA = await createTestOrg(`${TAG}-a`);
  orgB = await createTestOrg(`${TAG}-b`);
  adminA = await orgA.user("admin", "ADMIN");
  managerA = await orgA.user("manager", "MANAGER");
  adminB = await orgB.user("admin", "ADMIN");
  ids.a = await seed(orgA, adminA, "Alpha");
  ids.b = await seed(orgB, adminB, "Bravo");
});

afterAll(async () => {
  await orgB.remove();
  await orgA.remove();
});

describe("searchRecords across organisations", () => {
  it.each([
    ["an admin", () => adminA],
    ["a manager", () => managerA],
  ])("%s gets their own organisation's matches and none of the other's", async (_, who) => {
    const r = await searchRecords(who(), `${TAG} Shared`);
    expect(r.map((x) => x.id).sort()).toEqual([...ids.a].sort());
    expect(r.map((x) => x.group).sort()).toEqual([
      "Accounts",
      "Contacts",
      "Contracts",
      "Opportunities",
    ]);
    expect(r.some((x) => ids.b.includes(x.id))).toBe(false);
    expect(JSON.stringify(r)).not.toContain("Bravo");
  });

  it("a term only the other organisation has finds nothing", async () => {
    expect(await searchRecords(adminA, `${TAG} Shared Mills Bravo`)).toEqual([]);
    expect(await searchRecords(adminA, "Sharedson Bravo")).toEqual([]);
    expect(await searchRecords(adminA, `${TAG} Shared Racks Bravo`)).toEqual([]);
    expect(await searchRecords(adminA, `${TAG} Shared MSA Bravo`)).toEqual([]);
  });

  it("a contact's email shared by both organisations finds only the organisation's own contact", async () => {
    const r = await searchRecords(adminA, `${TAG}.shared@mills.example`);
    expect(r.map((x) => x.id)).toEqual([ids.a[1]]);
    expect(r[0]!.subtitle).toContain("Alpha");
  });

  it("the other organisation still finds its own records, unchanged", async () => {
    const r = await searchRecords(adminB, `${TAG} Shared`);
    expect(r.map((x) => x.id).sort()).toEqual([...ids.b].sort());
    expect(JSON.stringify(r)).not.toContain("Alpha");
  });
});
