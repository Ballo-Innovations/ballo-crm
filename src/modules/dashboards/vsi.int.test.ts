import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { ensureCatalogue } from "@/test/catalogue";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { getVsi } from "./queries";

// E6-02: the index from the database: sector ARR and pipeline equal SQL sums, and a sector
// that signed new business this quarter shows growth.
const TAG = `vsi${Date.now().toString(36)}`;
const NOW = new Date();
const DAY = 86_400_000;
let org: TestOrg;
let manager: SessionUser;
let rep: SessionUser;

beforeAll(async () => {
  org = await createTestOrg(TAG);
  await ensureCatalogue(org.db);
  manager = await org.user("manager", "MANAGER");
  rep = await org.user("rep", "REP");
  const account = async (name: string) => {
    const a = await org.db.account.create({
      data: { name: `${TAG} ${name}`, sector: "EDUCATION_HEALTH", ownerId: rep.id },
    });
    return a.id;
  };
  const customer = await account("College");
  await account("Prospect School");
  await org.db.subscription.createMany({
    data: [
      {
        accountId: customer,
        productCode: "FIB",
        annualValue: 180_000_00,
        startDate: new Date("2024-01-01T00:00:00Z"),
      },
      // Signed yesterday: in today's ARR, not in the ARR at the start of the quarter (unless
      // the quarter started today, when both are the same and growth is 0 or more).
      {
        accountId: customer,
        productCode: "COLO",
        annualValue: 150_000_00,
        startDate: new Date(NOW.getTime() - DAY),
      },
    ],
  });
  await org.db.opportunity.create({
    data: {
      accountId: customer,
      name: `${TAG} deal`,
      amount: 400_000_00,
      weightedValue: 123_456_00,
      stage: "PROPOSE",
      ownerId: rep.id,
      closeDate: new Date(NOW.getTime() + 30 * DAY),
    },
  });
});

afterAll(async () => {
  await org.remove();
});

const sql = async (query: string): Promise<number> => {
  const rows = await db.$queryRawUnsafe<{ v: bigint | number | null }[]>(query);
  return Number(rows[0]?.v ?? 0);
};

describe("getVsi", () => {
  it("has a row per sector with ranks 1 to 8", async () => {
    const vsi = await getVsi(manager, NOW);
    expect(vsi).toHaveLength(8);
    expect(vsi.map((r) => r.rank)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    const arrs = vsi.map((r) => r.arr);
    expect(arrs).toEqual([...arrs].sort((a, b) => b - a));
  });

  it("a sector's ARR, pipeline and penetration equal SQL computed from the tables", async () => {
    const row = (await getVsi(manager, NOW)).find((r) => r.sector === "EDUCATION_HEALTH")!;
    expect(row.arr).toBe(
      await sql(
        `SELECT SUM(s."annualValue") AS v FROM "Subscription" s JOIN "Account" a ON a.id = s."accountId" WHERE a."organisationId" = '${org.id}' AND a.sector = 'EDUCATION_HEALTH' AND s.active = true AND s."startDate" <= NOW()`,
      ),
    );
    expect(row.pipeline).toBe(
      await sql(
        `SELECT SUM(o."weightedValue") AS v FROM "Opportunity" o JOIN "Account" a ON a.id = o."accountId" WHERE a."organisationId" = '${org.id}' AND a.sector = 'EDUCATION_HEALTH' AND o.stage NOT IN ('CLOSED_WON', 'CLOSED_LOST')`,
      ),
    );
    const accounts = await sql(
      `SELECT COUNT(*) AS v FROM "Account" WHERE "organisationId" = '${org.id}' AND sector = 'EDUCATION_HEALTH'`,
    );
    const customers = await sql(
      `SELECT COUNT(DISTINCT a.id) AS v FROM "Account" a JOIN "Subscription" s ON s."accountId" = a.id WHERE a."organisationId" = '${org.id}' AND a.sector = 'EDUCATION_HEALTH' AND s.active = true AND s."startDate" <= NOW()`,
    );
    expect(row).toMatchObject({ accounts, customers });
    expect(row.penetration).toBeCloseTo(customers / accounts, 10);
    expect(row.arr).toBeGreaterThanOrEqual(330_000_00);
    expect(row.pipeline).toBeGreaterThanOrEqual(123_456_00);
  });

  it("new business shows as growth year on year", async () => {
    const row = (await getVsi(manager, NOW)).find((r) => r.sector === "EDUCATION_HEALTH")!;
    expect(row.growthYoY).not.toBeNull();
    expect(row.growthYoY!).toBeGreaterThan(0);
    expect(row.growthQoQ!).toBeGreaterThanOrEqual(0);
  });

  it("is refused for a sales rep", async () => {
    let err: unknown;
    try {
      await getVsi(rep, NOW);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).code).toBe("FORBIDDEN");
  });
});
