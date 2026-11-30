import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";

import { getAbmAccount, listStrategicAccounts } from "./queries";
import type { AbmParams } from "./types";

// E3-03: the ABM tab lists only Tier 1 and Tier 2 accounts with ARR (active subscriptions) and
// open pipeline (deals not won or lost); only ADMIN, MANAGER and MARKETING may read it.
// Builds its own users and accounts (CI's database is empty) and removes them afterwards.
const TAG = `abm${Date.now().toString(36)}`;
const userIds: string[] = [];
const accountIds: string[] = [];
let admin: SessionUser;
let marketing: SessionUser;
let rep: SessionUser;
let legal: SessionUser;
let tier1Id = "";
let tier3Id = "";
const PRODUCT = `${TAG}-P`;

const params = (over: Partial<AbmParams> = {}): AbmParams => ({
  q: TAG,
  tier: [],
  sort: "arr",
  dir: "desc",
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
  const mk = async (suffix: string, role: SessionUser["role"]): Promise<SessionUser> => {
    const u = await db.user.create({
      data: { email: `${TAG}-${suffix}@test.local`, name: `${TAG} ${suffix}`, password: "x", role },
    });
    userIds.push(u.id);
    return { id: u.id, email: u.email, name: u.name, role: u.role, teamId: u.teamId };
  };
  admin = await mk("admin", "ADMIN");
  marketing = await mk("mkt", "MARKETING");
  rep = await mk("rep", "REP");
  legal = await mk("legal", "LEGAL");

  const mkAccount = async (name: string, tier: "TIER1" | "TIER2" | "TIER3", engagement: number) => {
    const a = await db.account.create({
      data: {
        name: `${TAG} ${name}`,
        sector: "BANKING",
        tier,
        engagementScore: engagement,
        ownerId: admin.id,
      },
    });
    accountIds.push(a.id);
    return a.id;
  };
  await db.product.create({
    data: { code: PRODUCT, name: `${TAG} Fibre`, category: "Connectivity", listPrice: 1_000_00 },
  });
  tier1Id = await mkAccount("Zambezi Bank", "TIER1", 70);
  const tier2Id = await mkAccount("Lusaka Mills", "TIER2", 40);
  tier3Id = await mkAccount("Corner Shop", "TIER3", 10);

  await db.subscription.createMany({
    data: [
      {
        accountId: tier1Id,
        productCode: PRODUCT,
        annualValue: 5_000_000_00,
        active: true,
        startDate: new Date("2025-01-01"),
      },
      {
        accountId: tier1Id,
        productCode: PRODUCT,
        annualValue: 1_000_000_00,
        active: false,
        startDate: new Date("2024-01-01"),
      },
      {
        accountId: tier2Id,
        productCode: PRODUCT,
        annualValue: 2_000_000_00,
        active: true,
        startDate: new Date("2025-01-01"),
      },
      {
        accountId: tier3Id,
        productCode: PRODUCT,
        annualValue: 9_000_000_00,
        active: true,
        startDate: new Date("2025-01-01"),
      },
    ],
  });
  const opp = (
    accountId: string,
    name: string,
    amount: number,
    stage: "QUALIFY" | "NEGOTIATE" | "CLOSED_WON",
  ) =>
    db.opportunity.create({
      data: {
        accountId,
        name: `${TAG} ${name}`,
        amount,
        stage,
        ownerId: admin.id,
        closeDate: new Date("2027-01-31"),
      },
    });
  const open = await opp(tier1Id, "Racks", 300_000_00, "NEGOTIATE");
  await opp(tier1Id, "Fibre", 200_000_00, "QUALIFY");
  await opp(tier1Id, "Won deal", 900_000_00, "CLOSED_WON");

  const contact = await db.contact.create({
    data: {
      accountId: tier1Id,
      firstName: "Ruth",
      lastName: `${TAG}Phiri`,
      title: "CFO",
      stance: "SUPPORTER",
    },
  });
  await db.committeeMember.create({
    data: { opportunityId: open.id, contactId: contact.id, role: "ECONOMIC_BUYER", engaged: true },
  });
  await db.accountPlan.create({
    data: {
      accountId: tier1Id,
      objectives: "Grow colocation",
      strategy: "Land the CFO",
      playbook: [{ task: "Book a DC tour", done: false, dueDate: "2026-12-15" }],
    },
  });
});

afterAll(async () => {
  await db.committeeMember.deleteMany({
    where: { opportunity: { accountId: { in: accountIds } } },
  });
  await db.opportunity.deleteMany({ where: { accountId: { in: accountIds } } });
  await db.account.deleteMany({ where: { id: { in: accountIds } } });
  await db.product.deleteMany({ where: { code: PRODUCT } });
  await db.user.deleteMany({ where: { id: { in: userIds } } });
});

describe("listStrategicAccounts", () => {
  it("lists only Tier 1 and Tier 2 accounts, with ARR and open pipeline, ARR highest first", async () => {
    const res = await listStrategicAccounts(admin, params());
    expect(res.rows.map((r) => r.name)).toEqual([`${TAG} Zambezi Bank`, `${TAG} Lusaka Mills`]);
    expect(res.rows[0]).toMatchObject({
      sector: "BANKING",
      tier: "TIER1",
      owner: `${TAG} admin`,
      engagementScore: 70,
      arr: 5_000_000_00,
      pipeline: 500_000_00,
    });
    expect(res.rows[1]).toMatchObject({ tier: "TIER2", arr: 2_000_000_00, pipeline: 0 });
    expect(res.total).toBe(2);
    expect(res.rows.some((r) => r.id === tier3Id)).toBe(false);
  });

  it("searches and sorts", async () => {
    const mills = await listStrategicAccounts(admin, params({ q: `${TAG} mills` }));
    expect(mills.rows.map((r) => r.name)).toEqual([`${TAG} Lusaka Mills`]);
    const byEngagement = await listStrategicAccounts(
      marketing,
      params({ sort: "engagement", dir: "asc" }),
    );
    expect(byEngagement.rows.map((r) => r.engagementScore)).toEqual([40, 70]);
  });

  it("is forbidden for REP and LEGAL", async () => {
    expect((await caught(listStrategicAccounts(rep, params()))).code).toBe("FORBIDDEN");
    expect((await caught(listStrategicAccounts(legal, params()))).code).toBe("FORBIDDEN");
  });
});

describe("getAbmAccount", () => {
  it("returns the open deals with their committee, and the account plan", async () => {
    const a = await getAbmAccount(marketing, tier1Id);
    expect(a).toMatchObject({ name: `${TAG} Zambezi Bank`, tier: "TIER1", owner: `${TAG} admin` });
    expect(a?.deals.map((d) => d.name)).toEqual([`${TAG} Racks`, `${TAG} Fibre`]);
    expect(a?.deals[0]?.committee.members).toEqual([
      {
        id: expect.any(String),
        contactId: expect.any(String),
        name: `Ruth ${TAG}Phiri`,
        title: "CFO",
        stance: "SUPPORTER",
        role: "ECONOMIC_BUYER",
        engaged: true,
      },
    ]);
    expect(a?.deals[0]?.committee.contacts).toHaveLength(1);
    expect(a?.plan).toMatchObject({
      objectives: "Grow colocation",
      strategy: "Land the CFO",
      playbook: [{ task: "Book a DC tour", done: false, dueDate: "2026-12-15" }],
    });
  });

  it("is null for a Tier 3 account or an unknown id, and forbidden for a rep", async () => {
    expect(await getAbmAccount(admin, tier3Id)).toBeNull();
    expect(await getAbmAccount(admin, "nope")).toBeNull();
    expect((await caught(getAbmAccount(rep, tier1Id))).code).toBe("FORBIDDEN");
  });
});
