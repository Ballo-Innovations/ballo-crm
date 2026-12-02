import "server-only";

import { db } from "./db";
import { scopeArgs } from "./tenant-scope";

/**
 * The database as one organisation sees it (ADR-005). Every module reads and writes through
 * this, never through `db`: each call is filtered to `organisationId` and each new record is
 * stamped with it, so one customer's query cannot return or change another customer's data.
 *
 * `db` itself is for the few places with no organisation yet: sign-in, sign-up, resolving a
 * public token or key to its organisation, and the platform's own jobs that walk every one.
 */
export function tenantDb(organisationId: string) {
  if (!organisationId) throw new Error("tenantDb needs an organisation id.");
  return db.$extends({
    name: "tenant",
    // Readable on the client and on its transactions, for code that is handed one of them.
    client: { organisationId },
    query: {
      $allModels: {
        $allOperations({ model, operation, args, query }) {
          return query(
            scopeArgs(model, operation, args as Record<string, unknown>, organisationId),
          );
        },
      },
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
