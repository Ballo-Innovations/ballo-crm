import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { RbacUser } from "@/lib/rbac";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { listServices } from "./queries";

// E2-04 against a real database; builds its own data (CI's database is empty).
const TAG = `sv${Date.now().toString(36)}`;
const P1 = `${TAG}-A`;
const P2 = `${TAG}-B`;
let admin: RbacUser;
let otherTeam: RbacUser;
let accountId = "";
let org: TestOrg;

beforeAll(async () => {
  org = await createTestOrg(TAG);
  admin = await org.user("admin", "ADMIN");
  const owner = await org.user("o", "REP", `${TAG}-a`);
  otherTeam = await org.user("x", "REP", `${TAG}-b`);
  await org.db.product.createMany({
    data: [
      { code: P1, name: `${TAG} Fibre`, category: "Connectivity", listPrice: 18_000_000 },
      { code: P2, name: `${TAG} DRaaS`, category: "Cloud", listPrice: 20_000_000 },
    ],
  });
  const a = await org.db.account.create({
    data: {
      name: `${TAG} Kafue Gorge Mills`,
      sector: "MINING",
      ownerId: owner.id,
      subscriptions: {
        create: [
          {
            productCode: P1,
            annualValue: 21_000_000,
            usagePct: 85,
            startDate: new Date("2025-03-01"),
          },
        ],
      },
    },
  });
  accountId = a.id;
});

afterAll(() => org.remove());

describe("listServices", () => {
  it("returns the account's services with usage, and the catalogue products it lacks", async () => {
    const s = await listServices(admin, accountId);
    expect(s).not.toBeNull();
    expect(s!.active).toEqual([
      expect.objectContaining({ code: P1, annualValue: 21_000_000, usagePct: 85 }),
    ]);
    expect(s!.arr).toBe(21_000_000);
    expect(s!.whitespace.map((p) => p.code)).toContain(P2);
    expect(s!.whitespace.map((p) => p.code)).not.toContain(P1);
  });

  it("returns nothing for an account the user may not see", async () => {
    expect(await listServices(otherTeam, accountId)).toBeNull();
  });
});
