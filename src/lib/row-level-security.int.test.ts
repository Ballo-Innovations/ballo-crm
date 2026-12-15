import { Prisma } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { db } from "@/lib/db";
import { TENANT_ROLE, tenantDb } from "@/lib/tenant-db";
import { createTestOrg, type TestOrg } from "@/test/tenant";

// E21-18: Postgres row-level security as a second wall behind tenantDb. Policies on every
// business table are keyed by a per-transaction organisation setting that tenantDb sets;
// platform lookups (plain `db`) use the role that is not held by them; and a query made as the
// tenant role without the setting returns nothing.
const TAG = `rls${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

let a: TestOrg;
let b: TestOrg;
let accountA = "";
let accountB = "";

/** Runs one statement as the tenant role, with `organisationId` named or not at all. */
async function asTenant<T>(organisationId: string | null, sql: Prisma.Sql): Promise<T[]> {
  const results = await db.$transaction([
    db.$executeRawUnsafe(`SET LOCAL ROLE ${TENANT_ROLE}`),
    ...(organisationId
      ? [db.$executeRaw`SELECT set_config('app.organisation_id', ${organisationId}, true)`]
      : []),
    db.$queryRaw<T[]>(sql),
  ]);
  return results[results.length - 1] as T[];
}

beforeAll(async () => {
  a = await createTestOrg(`${TAG}-a`);
  b = await createTestOrg(`${TAG}-b`);
  const ownerA = await a.user("admin", "ADMIN");
  const ownerB = await b.user("admin", "ADMIN");
  accountA = (
    await a.db.account.create({ data: { name: `${TAG} A`, sector: "RETAIL", ownerId: ownerA.id } })
  ).id;
  accountB = (
    await b.db.account.create({ data: { name: `${TAG} B`, sector: "RETAIL", ownerId: ownerB.id } })
  ).id;
});

afterAll(async () => {
  await a.remove();
  await b.remove();
});

describe("the policies", () => {
  it("every business table has row-level security and the tenant policy", async () => {
    const models = Prisma.dmmf.datamodel.models
      .filter((m) => m.fields.some((f) => f.name === "organisationId"))
      .map((m) => m.dbName ?? m.name);
    expect(models.length).toBeGreaterThan(100);
    const rows = await db.$queryRaw<{ table: string; secured: boolean; policy: string | null }[]>`
      SELECT c.relname AS "table", c.relrowsecurity AS secured, p.polname AS policy
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = current_schema()
      LEFT JOIN pg_policy p ON p.polrelid = c.oid AND p.polname = 'tenant_isolation'
      WHERE c.relkind = 'r'`;
    const byTable = new Map(rows.map((r) => [r.table, r]));
    const unprotected = models.filter((m) => !byTable.get(m)?.secured || !byTable.get(m)?.policy);
    // A new business table needs `SELECT ballocrm_enable_tenant_policy('"<Table>"')` in its
    // migration.
    expect(unprotected).toEqual([]);
  });

  it("the tenant role cannot bypass them, and the app's own role is not held by them", async () => {
    const [role] = await db.$queryRaw<{ bypass: boolean; superuser: boolean; login: boolean }[]>`
      SELECT rolbypassrls AS bypass, rolsuper AS superuser, rolcanlogin AS login
      FROM pg_roles WHERE rolname = ${TENANT_ROLE}`;
    expect(role).toEqual({ bypass: false, superuser: false, login: false });
    // Platform lookups: plain `db` sees every organisation.
    const seen = await db.account.findMany({ where: { id: { in: [accountA, accountB] } } });
    expect(seen).toHaveLength(2);
  });
});

describe("a query as the tenant role", () => {
  it("returns nothing without the organisation setting", async () => {
    const rows = await asTenant<{ n: bigint }>(
      null,
      Prisma.sql`SELECT count(*) AS n FROM "Account"`,
    );
    expect(Number(rows[0]!.n)).toBe(0);
    const leads = await asTenant<{ n: bigint }>(
      null,
      Prisma.sql`SELECT count(*) AS n FROM "AuditLog"`,
    );
    expect(Number(leads[0]!.n)).toBe(0);
  });

  it("returns one organisation's rows with it, whatever the query asks for", async () => {
    const rows = await asTenant<{ id: string }>(
      a.id,
      Prisma.sql`SELECT id FROM "Account" WHERE id IN (${accountA}, ${accountB})`,
    );
    expect(rows.map((r) => r.id)).toEqual([accountA]);
    const all = await asTenant<{ organisationId: string }>(
      b.id,
      Prisma.sql`SELECT DISTINCT "organisationId" FROM "Account"`,
    );
    expect(all.map((r) => r.organisationId)).toEqual([b.id]);
  });

  it("cannot change or remove another organisation's rows", async () => {
    await db.$transaction([
      db.$executeRawUnsafe(`SET LOCAL ROLE ${TENANT_ROLE}`),
      db.$executeRaw`SELECT set_config('app.organisation_id', ${a.id}, true)`,
      db.$executeRaw`UPDATE "Account" SET name = 'taken' WHERE id = ${accountB}`,
      db.$executeRaw`DELETE FROM "Account" WHERE id = ${accountB}`,
    ]);
    const still = await db.account.findUniqueOrThrow({ where: { id: accountB } });
    expect(still.name).toBe(`${TAG} B`);
  });

  it("cannot write a row into another organisation", async () => {
    const move = db.$transaction([
      db.$executeRawUnsafe(`SET LOCAL ROLE ${TENANT_ROLE}`),
      db.$executeRaw`SELECT set_config('app.organisation_id', ${a.id}, true)`,
      db.$executeRaw`UPDATE "Account" SET "organisationId" = ${b.id} WHERE id = ${accountA}`,
    ]);
    await expect(move).rejects.toThrow(/row-level security/i);
    const still = await db.account.findUniqueOrThrow({ where: { id: accountA } });
    expect(still.organisationId).toBe(a.id);
  });
});

describe("tenantDb behind the wall", () => {
  it("reads and writes its own organisation as before", async () => {
    expect(await a.db.account.findMany({ where: { name: { startsWith: TAG } } })).toHaveLength(1);
    expect(await a.db.account.findUnique({ where: { id: accountB } })).toBeNull();
    const renamed = await a.db.account.update({
      where: { id: accountA },
      data: { city: "Lusaka" },
    });
    expect(renamed.city).toBe("Lusaka");
  });

  it("an unfiltered query inside its transaction still sees one organisation", async () => {
    const ids = await tenantDb(a.id).$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "Account" WHERE id IN (${accountA}, ${accountB})`;
      return rows.map((r) => r.id);
    });
    expect(ids).toEqual([accountA]);
  });

  it("keeps a transaction whole: a failure undoes what came before it", async () => {
    const failed = tenantDb(a.id).$transaction(async (tx) => {
      await tx.account.update({ where: { id: accountA }, data: { city: "Ndola" } });
      throw new Error("stop");
    });
    await expect(failed).rejects.toThrow("stop");
    expect((await a.db.account.findUniqueOrThrow({ where: { id: accountA } })).city).toBe("Lusaka");
  });

  it("runs a list of calls as one and gives back their results only", async () => {
    const client = tenantDb(a.id);
    const [count, account] = await client.$transaction([
      client.account.count({ where: { name: { startsWith: TAG } } }),
      client.account.findUniqueOrThrow({ where: { id: accountA } }),
    ]);
    expect(count).toBe(1);
    expect(account.id).toBe(accountA);
  });

  it("leaves nothing behind on the connection", async () => {
    await a.db.account.count();
    const [after] = await db.$queryRaw<{ org: string | null; role: string }[]>`
      SELECT current_setting('app.organisation_id', true) AS org, current_user::text AS role`;
    expect(after!.org ?? "").toBe("");
    expect(after!.role).not.toBe(TENANT_ROLE);
  });
});
