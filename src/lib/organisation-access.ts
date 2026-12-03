import type { OrganisationStatus, Plan } from "@prisma/client";

import { AppError } from "./errors";

/**
 * What an organisation may do right now (E12-11, E12-14). This is the one place the rule lives:
 * the tenant client (`src/lib/tenant-db.ts`), `withAudit`, the webhooks, the public form, the
 * session and the banner all ask it. Pure and client-safe: only types come from Prisma.
 *
 * - FULL: everything.
 * - READ_ONLY: the free trial is over and nothing has been paid, or the last paid month ran out
 *   more than PAYMENT_GRACE_DAYS ago without a renewal (E12-10). Members sign in, read and
 *   export; nothing can be created, changed or deleted until an admin pays (Settings, Billing)
 *   or the platform console makes it ACTIVE. Paying is the one write a read-only organisation
 *   may make: the Payment table is always writable and billing audits with `asBilling`.
 * - SUSPENDED: closed by the platform. Nobody can open it, by any route.
 */
export type OrganisationAccess = "FULL" | "READ_ONLY" | "SUSPENDED";

export type AccessFacts = {
  status: OrganisationStatus;
  plan: Plan;
  trialEndsAt: Date | null;
  /**
   * The end of the last paid month (E12-10). Null or left out: nothing paid through BalloCRM,
   * so an ACTIVE organisation was made so by hand and has no month to run out.
   */
  paidUntil?: Date | null;
};

const DAY_MS = 86_400_000;

/**
 * Days an ACTIVE organisation keeps full use after its paid month ends without a renewal, so a
 * payment made a day late (or a phone approval that took a while) does not lock anyone out.
 */
export const PAYMENT_GRACE_DAYS = 3;

/** The moment a paid month that ends at `paidUntil` stops giving full use. */
export function graceEndsAt(paidUntil: Date): Date {
  return new Date(paidUntil.getTime() + PAYMENT_GRACE_DAYS * DAY_MS);
}

/**
 * The trial runs up to, and not including, `trialEndsAt`: full access in the last second of day
 * 14, read-only from the first of day 15. Enterprise organisations have nothing to run out; a
 * trial with no end date has not ended. An ACTIVE organisation has full use while its paid month
 * runs and PAYMENT_GRACE_DAYS after, and is read-only from then until it pays again; one with no
 * `paidUntil` (made ACTIVE by hand) keeps full use.
 */
export function organisationAccess(org: AccessFacts, now: Date): OrganisationAccess {
  if (org.status === "SUSPENDED") return "SUSPENDED";
  if (org.plan === "ENTERPRISE") return "FULL";
  if (org.status === "ACTIVE") {
    if (!org.paidUntil) return "FULL";
    return now.getTime() < graceEndsAt(org.paidUntil).getTime() ? "FULL" : "READ_ONLY";
  }
  if (org.trialEndsAt && now.getTime() >= org.trialEndsAt.getTime()) return "READ_ONLY";
  return "FULL";
}

/** Why a read-only organisation is read-only, for the banner: the trial or a lapsed payment. */
export function readOnlyReason(org: AccessFacts): "TRIAL_ENDED" | "PAYMENT_OVERDUE" {
  return org.status === "ACTIVE" && org.paidUntil ? "PAYMENT_OVERDUE" : "TRIAL_ENDED";
}

/** Where an admin goes to keep using the product: the Billing tab, to pay (E12-10). */
export const CONTINUE_PATH = "/settings?tab=billing";

export const READ_ONLY_MESSAGE = `This organisation is read-only: its free trial has ended or its paid month has run out. To keep working, an admin can pay for a plan in Settings, Billing (${CONTINUE_PATH}).`;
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
 * calls, the cache of Brutus replies, and payments (E12-10). None of them is a record the
 * customer works on.
 */
export const ALWAYS_WRITABLE_MODELS: ReadonlySet<string> = new Set([
  "AuditLog",
  "IntegrationLog",
  "AiArtifact",
  // E12-10: paying is how a read-only organisation gets out, so its payments must be recorded.
  "Payment",
]);

/** True when this call through the tenant client must first pass the access rule. */
export function isGatedWrite(model: string, operation: string): boolean {
  return WRITE_OPERATIONS.has(operation) && !ALWAYS_WRITABLE_MODELS.has(model);
}
