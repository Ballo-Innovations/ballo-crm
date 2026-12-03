import "server-only";

import { Prisma } from "@prisma/client";

import { auditDiff } from "./audit-diff";
import type { SessionUser } from "./auth";
import { assertOrganisationOpen, assertOrganisationWritable } from "./organisation";
import { tenantDb } from "./tenant-db";

export type AuditAction = "CREATE" | "UPDATE" | "DELETE" | "EXPORT" | "ERASE";

/** A fixed value, or one read from the action's result (for example the id of a new record). */
type FromResult<T, V> = V | ((result: T) => V);

export type AuditEntry<T = unknown> = {
  actor: SessionUser | null;
  /**
   * The organisation the change belongs to. Taken from the actor; required when there is no
   * actor (a webhook, the public form, a scheduled job). When given it wins over the actor's,
   * for the one change that is about another organisation: creating a new one.
   */
  organisationId?: FromResult<T, string>;
  entity: string;
  entityId: FromResult<T, string>;
  action: AuditAction;
  /** The record before the change (UPDATE, DELETE, ERASE). */
  before?: unknown;
  /** The record after the change (CREATE, UPDATE); pass a function to take it from the result. */
  after?: FromResult<T, unknown>;
  /**
   * The platform acting on an organisation from outside it (the platform console, E12-14):
   * allowed whatever the organisation's state, since this is how a suspended or expired one is
   * brought back. Nothing inside an organisation may set it (organisation-access.test.ts).
   */
  asPlatform?: true;
  /**
   * Paying for a plan and what follows from it (E12-10): allowed while the organisation is
   * read-only, since paying is the way out of read-only, but never while it is suspended. Only
   * the billing module may set it (organisation-access.test.ts).
   */
  asBilling?: true;
};

/**
 * The organisation that must be allowed to write before this action runs, or null when there is
 * nothing to check: an EXPORT is a read, the platform console acts from outside, and an id taken
 * from the result belongs to an organisation this very action creates.
 */
function organisationToCheck<T>(entry: AuditEntry<T>): string | null {
  if (entry.action === "EXPORT" || entry.asPlatform) return null;
  if (typeof entry.organisationId === "function") return null;
  return entry.organisationId ?? entry.actor?.organisationId ?? null;
}

/** Billing's check: open (not suspended) is enough, read-only is fine. */
async function assertAllowed<T>(entry: AuditEntry<T>, organisationId: string): Promise<void> {
  if (entry.asBilling) await assertOrganisationOpen(organisationId);
  else await assertOrganisationWritable(organisationId);
}

function resolve<T, V>(value: FromResult<T, V>, result: T): V {
  return typeof value === "function" ? (value as (r: T) => V)(result) : value;
}

/**
 * Every mutating server action runs through this: it runs the action, then writes one AuditLog
 * row with the actor, entity, id, action and a before/after diff (only the changed fields for an
 * UPDATE; secrets redacted). A failed action writes no row and its error is rethrown.
 *
 * Before the action runs, the organisation must be allowed to write (E12-11, E12-14): one whose
 * trial has ended or that is suspended gets FORBIDDEN and the action never starts, so nothing
 * is sent, stored or half done. The tenant client makes the same check on every write; this one
 * also covers the few audited writes to the platform's own tables (memberships, the
 * organisation's settings).
 */
export async function withAudit<T>(entry: AuditEntry<T>, run: () => Promise<T>): Promise<T> {
  const toCheck = organisationToCheck(entry);
  if (toCheck) await assertAllowed(entry, toCheck);
  const result = await run();

  const organisationId =
    (entry.organisationId === undefined ? undefined : resolve(entry.organisationId, result)) ??
    entry.actor?.organisationId;
  if (!organisationId) throw new Error("An audit entry needs an actor or an organisation.");

  const diff = auditDiff(entry.before, resolve(entry.after, result));
  await tenantDb(organisationId).auditLog.create({
    data: {
      actorId: entry.actor?.id ?? null,
      entity: entry.entity,
      entityId: resolve(entry.entityId, result),
      action: entry.action,
      before: diff.before ?? Prisma.DbNull,
      after: diff.after ?? Prisma.DbNull,
    },
  });

  return result;
}
