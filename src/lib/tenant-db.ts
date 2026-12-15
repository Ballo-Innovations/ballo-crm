import "server-only";

import { AsyncLocalStorage } from "node:async_hooks";

import type { Prisma } from "@prisma/client";

import { db } from "./db";
import { assertOrganisationWritable } from "./organisation";
import { isGatedWrite } from "./organisation-access";
import { scopeArgs } from "./tenant-scope";

/**
 * The database as one organisation sees it (ADR-005). Every module reads and writes through
 * this, never through `db`: each call is filtered to `organisationId` and each new record is
 * stamped with it, so one customer's query cannot return or change another customer's data.
 *
 * It is also where a read-only or suspended organisation stops writing (E12-11, E12-14): every
 * create, update and delete first asks `assertOrganisationWritable`, and gets FORBIDDEN when the
 * trial has ended or the organisation is suspended. Reads are never held back. The answer is
 * looked up once per client, and a client lives for one request, so an organisation made ACTIVE
 * can write again on its next request.
 *
 * Behind it stands a second wall (E21-18): Postgres row-level security. Each call runs in a
 * transaction that steps down to a role held by a policy on every business table, with this
 * organisation named in `app.organisation_id`; a query that somehow lost its filter still gets
 * this organisation's rows only, and one with no organisation named gets none.
 *
 * `db` itself is for the few places with no organisation yet: sign-in, sign-up, resolving a
 * public token or key to its organisation, and the platform's own jobs that walk every one.
 */
/** The role tenantDb steps down to; it owns nothing and cannot bypass row-level security. */
export const TENANT_ROLE = "ballocrm_tenant";

/** Set while the callback of a tenant transaction runs: the organisation it is pinned to. */
const openTransaction = new AsyncLocalStorage<string>();

type Raw = {
  $executeRawUnsafe(sql: string): Prisma.PrismaPromise<number>;
  $executeRaw(sql: TemplateStringsArray, ...values: unknown[]): Prisma.PrismaPromise<number>;
};

/**
 * The two statements that put a transaction behind the row-level security policies (E21-18):
 * step down to the tenant role and name the organisation. Both last until the transaction ends,
 * so a pooled connection never carries one organisation into another's request.
 */
function wall(client: Raw, organisationId: string) {
  return [
    client.$executeRawUnsafe(`SET LOCAL ROLE ${TENANT_ROLE}`),
    client.$executeRaw`SELECT set_config('app.organisation_id', ${organisationId}, true)`,
  ] as const;
}

type Transaction = (arg: unknown, options?: unknown) => Promise<unknown>;

export function tenantDb(organisationId: string) {
  if (!organisationId) throw new Error("tenantDb needs an organisation id.");
  let writable: Promise<void> | undefined;
  const extended = db.$extends({
    name: "tenant",
    // Readable on the client and on its transactions, for code that is handed one of them.
    client: { organisationId },
    query: {
      $allModels: {
        async $allOperations(params) {
          const { model, operation, args, query } = params;
          if (isGatedWrite(model, operation)) {
            writable ??= assertOrganisationWritable(organisationId);
            await writable;
          }
          const scoped = scopeArgs(
            model,
            operation,
            args as Record<string, unknown>,
            organisationId,
          );
          // Inside a transaction the wall is already up (see `transaction` below).
          const internal = (params as unknown as { __internalParams?: { transaction?: unknown } })
            .__internalParams;
          if (internal?.transaction || openTransaction.getStore() === organisationId) {
            return query(scoped);
          }
          // On its own: a short transaction of its own, so the role and the organisation are
          // set for this query and gone with it.
          const [, , result] = await db.$transaction([...wall(db, organisationId), query(scoped)]);
          return result;
        },
      },
    },
  });

  const run = extended.$transaction.bind(extended) as unknown as Transaction;
  const transaction: Transaction = (arg, options) => {
    if (typeof arg === "function") {
      const work = arg as (tx: Raw) => Promise<unknown>;
      return run(async (tx: Raw) => {
        for (const statement of wall(tx, organisationId)) await statement;
        return openTransaction.run(organisationId, () => work(tx));
      }, options);
    }
    // A list of calls run as one: the wall goes up first, and its two results are left out.
    const calls = arg as Prisma.PrismaPromise<unknown>[];
    return openTransaction
      .run(organisationId, () => run([...wall(extended, organisationId), ...calls], options))
      .then((results) => (results as unknown[]).slice(2));
  };

  // The same client, with transactions that start behind the wall.
  return new Proxy(extended, {
    get(target, prop) {
      if (prop === "$transaction") return transaction;
      return Reflect.get(target, prop);
    },
  });
}

export type TenantDb = ReturnType<typeof tenantDb>;

/**
 * The tenant client or a transaction opened on it: what a function takes when it may run
 * inside a caller's transaction. Both are pinned to the same organisation.
 */
export type TenantClient = Omit<
  TenantDb,
  "$connect" | "$disconnect" | "$on" | "$transaction" | "$use" | "$extends"
>;
