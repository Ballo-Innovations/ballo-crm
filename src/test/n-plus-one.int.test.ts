import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";

// E10-06: no N+1 queries on the Kanban, the deal drawer or Account 360. Each loader must run
// the same number of queries for a record with one of everything as for one with many.
//
// A query-logging client is installed where src/lib/org.db.ts looks for its singleton, before
// anything imports it, so the app's own queries are counted without changing src/lib.
const logged = new PrismaClient({ log: [{ emit: "event", level: "query" }] });
let queries = 0;
// Row-level security (E21-18) wraps each tenant query in a short transaction that names the
// organisation. Those statements are the same for every query, so they are not counted: the
// count is the app's own reads.
const WRAPPER = /^(BEGIN|COMMIT|ROLLBACK)\b|set_config\('role'/i;
logged.$on("query", (event) => {
  if (!WRAPPER.test(event.query)) queries += 1;
});
(globalThis as unknown as { prisma?: PrismaClient }).prisma = logged;

// Imported after the logging client is in place: both reach src/lib/org.db.ts.
const { createTestOrg } = await import("@/test/tenant");
const { ensureCatalogue } = await import("@/test/catalogue");
const { listBoard, getOpportunity } = await import("@/modules/pipeline/queries");
const { parseBoardParams } = await import("@/modules/pipeline/service");
const { getCommitteeView } = await import("@/modules/abm/queries");
const accounts = await import("@/modules/accounts/queries");

const TAG = `np1${Date.now().toString(36)}`;
let org: Awaited<ReturnType<typeof createTestOrg>>;
let admin: SessionUser;
const small = { account: "", deal: "" };
const big = { account: "", deal: "" };

/**
 * Prisma delivers "query" events a moment after the query's promise resolves, so an event can
 * arrive after the count was read (and land in the next count). Wait until no new event has
 * arrived for a short while before starting and before reading.
 */
async function settled(): Promise<void> {
  let seen = -1;
  while (seen !== queries) {
    seen = queries;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

async function count(run: () => Promise<unknown>): Promise<number> {
  await settled();
  queries = 0;
  await run();
  await settled();
  return queries;
}

async function makeAccount(n: number, ownerId: string, productCodes: string[]) {
  const account = await org.db.account.create({
    data: { name: `${TAG} ${n}`, sector: "BANKING", ownerId },
  });
  const contacts = await Promise.all(
    Array.from({ length: n }, (_, i) =>
      org.db.contact.create({ data: { accountId: account.id, firstName: `C${i}`, lastName: TAG } }),
    ),
  );
  const deals = await Promise.all(
    Array.from({ length: n }, (_, i) =>
      org.db.opportunity.create({
        data: {
          accountId: account.id,
          name: `${TAG} deal ${n}-${i}`,
          amount: 1_000_00 * (i + 1),
          closeDate: new Date(Date.UTC(2027, 0, 1)),
          ownerId,
        },
      }),
    ),
  );
  const deal = deals[0]!;
  await org.db.committeeMember.createMany({
    data: contacts.map((c) => ({ opportunityId: deal.id, contactId: c.id, role: "USER" as const })),
  });
  await org.db.engagementEvent.createMany({
    data: contacts.map((c, i) => ({
      accountId: account.id,
      opportunityId: deal.id,
      contactId: c.id,
      type: "MEETING" as const,
      title: `${TAG} meeting ${i}`,
      createdById: ownerId,
    })),
  });
  await org.db.subscription.createMany({
    data: productCodes.slice(0, n).map((productCode) => ({
      accountId: account.id,
      productCode,
      annualValue: 50_000_00,
      startDate: new Date(Date.UTC(2026, 0, 1)),
    })),
  });
  return { account: account.id, deal: deal.id };
}

beforeAll(async () => {
  org = await createTestOrg(TAG);
  admin = await org.user("admin", "ADMIN");
  const codes = (await ensureCatalogue(org.db)).map((p) => p.code);
  Object.assign(small, await makeAccount(1, admin.id, codes));
  Object.assign(big, await makeAccount(8, admin.id, codes));
});

afterAll(async () => {
  await org?.remove();
  await logged.$disconnect();
});

describe("query counts do not grow with the data (no N+1)", () => {
  it("Kanban: one deal or nine, the same queries", async () => {
    const one = await count(() => listBoard(admin, parseBoardParams({ q: `${TAG} deal 1-` })));
    const many = await count(() => listBoard(admin, parseBoardParams({ q: TAG })));
    expect(many).toBe(one);
    expect(one).toBeLessThanOrEqual(6);
  });

  it("deal drawer: committee and activity of one or eight, the same queries", async () => {
    const load = (id: string) =>
      Promise.all([getOpportunity(admin, id), getCommitteeView(admin, id)]);
    const one = await count(() => load(small.deal));
    const many = await count(() => load(big.deal));
    expect(many).toBe(one);
    expect(one).toBeLessThanOrEqual(14);
  });

  it("Account 360: every tab, one of everything or eight, the same queries", async () => {
    const load = (id: string) =>
      Promise.all([
        accounts.getAccountOverview(admin, id),
        accounts.listContacts(admin, id),
        accounts.listServices(admin, id),
        accounts.listTimeline(admin, id, { types: [], limit: 50 }),
        accounts.canEditAccount(admin, id),
      ]);
    const one = await count(() => load(small.account));
    const many = await count(() => load(big.account));
    expect(many).toBe(one);
    expect(one).toBeLessThanOrEqual(16);
  });
});
