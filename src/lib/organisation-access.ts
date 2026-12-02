import type { OrganisationStatus, Plan } from "@prisma/client";

import { AppError } from "./errors";

/**
 * What an organisation may do right now (E12-11, E12-14). This is the one place the rule lives:
 * the tenant client (`src/lib/tenant-db.ts`), `withAudit`, the webhooks, the public form, the
 * session and the banner all ask it. Pure and client-safe: only types come from Prisma.
 *
 * - FULL: everything.
 * - READ_ONLY: the free trial is over and the organisation is not ACTIVE. Members sign in, read
 *   and export; nothing can be created, changed or deleted until it is made ACTIVE (today from
 *   the platform console, later by a payment, E12-10).
 * - SUSPENDED: closed by the platform. Nobody can open it, by any route.
 */
export type OrganisationAccess = "FULL" | "READ_ONLY" | "SUSPENDED";

export type AccessFacts = {
  status: OrganisationStatus;
  plan: Plan;
  trialEndsAt: Date | null;
};

/**
 * The trial runs up to, and not including, `trialEndsAt`: full access in the last second of day
 * 14, read-only from the first of day 15. ACTIVE and Enterprise organisations have no trial to
 * run out; a trial with no end date has not ended.
 */
export function organisationAccess(org: AccessFacts, now: Date): OrganisationAccess {
  if (org.status === "SUSPENDED") return "SUSPENDED";
  if (org.status === "ACTIVE" || org.plan === "ENTERPRISE") return "FULL";
  if (org.trialEndsAt && now.getTime() >= org.trialEndsAt.getTime()) return "READ_ONLY";
  return "FULL";
}

/** Where someone goes to keep using the product after the trial. There is no payment screen yet. */
export const CONTINUE_PATH = "/enquiry";

export const READ_ONLY_MESSAGE = `The free trial has ended, so this organisation is read-only. To keep working, talk to the BalloCRM team at ${CONTINUE_PATH}.`;
export const SUSPENDED_MESSAGE = "This organisation is suspended.";

/** The error a write gets when the organisation may not write, or null when it may. */
export function writeRefusal(access: OrganisationAccess): AppError | null {
  if (access === "FULL") return null;
  return new AppError("FORBIDDEN", access === "READ_ONLY" ? READ_ONLY_MESSAGE : SUSPENDED_MESSAGE);
}

export type WebhookRefusal = {
  status: 401 | 403;
  body: { error: { code: "UNAUTHENTICATED" | "FORBIDDEN"; message: string } };
};

/**
 * What a correctly signed webhook is told when its organisation may not write, or null when it
 * may. Nothing is stored either way. A suspended organisation answers exactly like a bad
 * signature, as an unknown one does, so the sender learns nothing about it. A read-only one
 * says so with 403: the sender's retries then deliver the event if the organisation is made
 * ACTIVE in time, and a person reading the sender's log sees why it was refused.
 */
export function webhookRefusal(access: OrganisationAccess): WebhookRefusal | null {
  if (access === "FULL") return null;
  if (access === "SUSPENDED") {
    return {
      status: 401,
      body: { error: { code: "UNAUTHENTICATED", message: "Invalid or missing signature." } },
    };
  }
  return { status: 403, body: { error: { code: "FORBIDDEN", message: READ_ONLY_MESSAGE } } };
}

/** What the public enquiry form of a read-only organisation answers. Nothing is stored. */
export const FORM_CLOSED_MESSAGE = "This form is not taking enquiries at the moment.";

/** Every Prisma model operation that creates, changes or deletes rows. */
export const WRITE_OPERATIONS: ReadonlySet<string> = new Set([
  "create",
  "createMany",
  "createManyAndReturn",
  "update",
  "updateMany",
  "updateManyAndReturn",
  "upsert",
  "delete",
  "deleteMany",
]);

/**
 * Tables the platform itself writes while an organisation only reads: the audit log (an export
 * is audited; so is what the platform console does to the organisation), the log of integration
 * calls, and the cache of Brutus replies. None of them is a record the customer works on.
 */
export const ALWAYS_WRITABLE_MODELS: ReadonlySet<string> = new Set([
  "AuditLog",
  "IntegrationLog",
  "AiArtifact",
]);

/** True when this call through the tenant client must first pass the access rule. */
export function isGatedWrite(model: string, operation: string): boolean {
  return WRITE_OPERATIONS.has(operation) && !ALWAYS_WRITABLE_MODELS.has(model);
}
