// billing module - paying for a plan (E12-10).
//
// Read queries. Payments go through `tenantDb`. The organisation's own row (plan, status, paid
// until) and the count of its active members are the platform's tables, so they use `db` and
// always name the session's organisation, as organisations/queries.ts does.

import "server-only";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { graceEndsAt } from "@/lib/organisation-access";
import { assertCan } from "@/lib/rbac";
import { tenantDb, type TenantClient } from "@/lib/tenant-db";

import { PAYABLE_PLANS, quote, standing, type BillingOrg, type LastPaid } from "./service";
import type { BillingView, PaymentRow } from "./types";

/** How many payments the Billing tab lists: two years of months, with room for retries. */
export const PAYMENTS_LIMIT = 36;

export const PAYMENT_FIELDS = {
  id: true,
  reference: true,
  invoiceNumber: true,
  kind: true,
  plan: true,
  seats: true,
  pricePerSeat: true,
  credit: true,
  amount: true,
  currency: true,
  method: true,
  network: true,
  accountMasked: true,
  periodStart: true,
  periodEnd: true,
  status: true,
  failureReason: true,
  createdAt: true,
  confirmedAt: true,
} as const;

export const BILLING_ORG_FIELDS = {
  name: true,
  slug: true,
  status: true,
  plan: true,
  trialEndsAt: true,
  paidUntil: true,
  nextPlan: true,
} as const;

/** The organisation's own billing facts. Null when it no longer exists. */
export function billingOrganisation(organisationId: string) {
  return db.organisation.findUnique({ where: { id: organisationId }, select: BILLING_ORG_FIELDS });
}

/** Active members: the seats a payment is for. */
export function activeMembers(organisationId: string): Promise<number> {
  return db.membership.count({ where: { organisationId, active: true } });
}

/** The latest PAID payment, for an upgrade's credit. */
export async function lastPaidPayment(client: TenantClient): Promise<LastPaid> {
  return client.payment.findFirst({
    where: { status: "PAID" },
    orderBy: [{ confirmedAt: "desc" }, { id: "desc" }],
    select: { amount: true, periodStart: true, periodEnd: true },
  });
}

/** Everything the Billing tab shows. ADMIN only. */
export async function getBilling(user: SessionUser, now: Date = new Date()): Promise<BillingView> {
  assertCan(user, "admin.manage");
  const client = tenantDb(user.organisationId);
  const [org, members, payments, lastPaid] = await Promise.all([
    billingOrganisation(user.organisationId),
    activeMembers(user.organisationId),
    client.payment.findMany({
      select: PAYMENT_FIELDS,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: PAYMENTS_LIMIT,
    }),
    lastPaidPayment(client),
  ]);
  if (!org) throw new Error("The organisation no longer exists.");
  const facts: BillingOrg = org;
  const rows: PaymentRow[] = payments;
  return {
    name: org.name,
    plan: org.plan,
    status: org.status,
    standing: standing(facts, now),
    trialEndsAt: org.trialEndsAt,
    paidUntil: org.paidUntil,
    readOnlyFrom: org.status === "ACTIVE" && org.paidUntil ? graceEndsAt(org.paidUntil) : null,
    nextPlan: org.nextPlan,
    activeMembers: members,
    quotes: Object.fromEntries(
      PAYABLE_PLANS.map((plan) => [
        plan,
        quote({ org: facts, plan, activeMembers: members, lastPaid, now }),
      ]),
    ) as BillingView["quotes"],
    pending: rows.find((p) => p.status === "PENDING") ?? null,
    payments: rows,
  };
}
