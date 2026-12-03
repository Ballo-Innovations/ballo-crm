// billing module - paying for a plan (E12-10).
//
// Writes. Order: role check -> zod parse -> withAudit. Payments go through `tenantDb` (the
// Payment table stays writable while the organisation is read-only: paying is the way out). The
// organisation's own row (status, plan, paid until) is the platform's table and is changed with
// `db`, like organisations/mutations.ts; its audit uses `asBilling`, which lets a read-only
// organisation through and stops a suspended one.
//
// Confirming is idempotent. A payment moves from PENDING (or ABANDONED, when the approval came
// late) to PAID in one conditional update, so however many status checks and callbacks arrive,
// one of them wins and the rest change nothing. Only then is the organisation updated, and that
// patch is safe to apply again: a confirmation that stopped half way is finished by the next
// status check. Nothing is ever marked paid on a callback's word: the provider is asked.

import "server-only";

import { randomBytes } from "node:crypto";

import { Prisma, type PaymentStatus } from "@prisma/client";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { AppError } from "@/lib/errors";
import { assertCan } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";
import { parseInput } from "@/lib/validation";
import { getAdapter } from "@/modules/integrations/registry";
import type { PaymentProviderState, SafeAdapter } from "@/modules/integrations/types";

import { activeMembers, billingOrganisation, lastPaidPayment, PAYMENT_FIELDS } from "./queries";
import {
  confirmationPatch,
  invoiceNumber,
  isStale,
  maskMsisdn,
  matchesAmount,
  narration,
  needsConfirmation,
  networkOf,
  paymentReference,
  planChange,
  quote,
} from "./service";
import {
  changePlanSchema,
  paymentIdSchema,
  startPaymentSchema,
  type PaymentOutcome,
  type PaymentRow,
} from "./types";

export type PaymentsPort = Pick<
  SafeAdapter<"payments">,
  "provider" | "collectMobileMoney" | "checkStatus"
>;

/** What tests replace: the provider, the clock and the random part of a reference. */
export type BillingDeps = {
  payments?: PaymentsPort;
  now?: Date;
  random?: () => string;
  /** The app's public address, for the provider's callback. Defaults to NEXTAUTH_URL. */
  appUrl?: string | null;
};

const DECLINED = "The payment was declined on the phone, or the wallet had too little money.";
const ABANDONED = "The payment was not approved on the phone in time.";
const MISMATCH =
  "The provider reported a different amount, so the plan was not changed. Contact the BalloCRM team.";

function paymentsFor(organisationId: string, deps: BillingDeps): PaymentsPort {
  return deps.payments ?? getAdapter("payments", { organisationId });
}

function appUrl(deps: BillingDeps): string | null {
  if (deps.appUrl !== undefined) return deps.appUrl;
  try {
    return getEnv().NEXTAUTH_URL;
  } catch {
    return null;
  }
}

/** Where Lipila posts the outcome: our webhook, naming the organisation (ADR-005). */
function callbackUrl(deps: BillingDeps, slug: string): string | undefined {
  const base = appUrl(deps);
  if (!base) return undefined;
  return `${base.replace(/\/+$/, "")}/api/v1/webhooks/lipila?org=${encodeURIComponent(slug)}`;
}

const outcome = (row: { id: string; status: PaymentStatus; failureReason: string | null }) => ({
  id: row.id,
  status: row.status,
  message: row.failureReason,
});

/**
 * Moves a payment from one of `from` to a new status and audits it, or does nothing when another
 * request moved it first. True when this call made the change.
 */
async function transition(
  organisationId: string,
  actor: SessionUser | null,
  payment: Pick<PaymentRow, "id" | "status">,
  from: PaymentStatus[],
  data: Prisma.PaymentUpdateManyMutationInput & { status: PaymentStatus },
): Promise<boolean> {
  const changed = await tenantDb(organisationId).payment.updateMany({
    where: { id: payment.id, status: { in: from } },
    data,
  });
  if (changed.count === 0) return false;
  await withAudit(
    {
      actor,
      organisationId,
      asBilling: true,
      entity: "Payment",
      entityId: payment.id,
      action: "UPDATE",
      before: { status: payment.status },
      after: { status: data.status, failureReason: data.failureReason ?? null },
    },
    async () => null,
  );
  return true;
}

/** The next invoice number of the year, retried if two confirmations race for it. */
async function assignInvoiceNumber(organisationId: string, paymentId: string, now: Date) {
  const client = tenantDb(organisationId);
  const year = now.getUTCFullYear();
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const issued = await client.payment.count({
      where: { invoiceNumber: { startsWith: `INV-${year}-` } },
    });
    const number = invoiceNumber(year, issued + 1 + attempt);
    try {
      await client.payment.update({ where: { id: paymentId }, data: { invoiceNumber: number } });
      return number;
    } catch (err) {
      const taken = err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";
      if (!taken) throw err;
    }
  }
  return null;
}

/** Brings the organisation up to a PAID payment: ACTIVE, the plan paid for, paid until. */
async function applyToOrganisation(
  organisationId: string,
  actor: SessionUser | null,
  payment: Pick<PaymentRow, "plan" | "periodEnd">,
): Promise<void> {
  const org = await billingOrganisation(organisationId);
  if (!org || !needsConfirmation(org, payment)) return;
  const patch = confirmationPatch(org, payment);
  const audited = (o: {
    status: string;
    plan: string;
    paidUntil: Date | null;
    nextPlan: string | null;
  }) => ({
    status: o.status,
    plan: o.plan,
    paidUntil: o.paidUntil?.toISOString() ?? null,
    nextPlan: o.nextPlan,
  });
  try {
    await withAudit(
      {
        actor,
        organisationId,
        asBilling: true,
        entity: "Organisation",
        entityId: organisationId,
        action: "UPDATE",
        before: audited(org),
        after: audited,
      },
      () =>
        db.organisation.update({
          where: { id: organisationId },
          data: patch,
          select: { status: true, plan: true, paidUntil: true, nextPlan: true },
        }),
    );
  } catch (err) {
    // Suspended since the payment started: the payment stays PAID and is applied by the next
    // status check once the organisation is reactivated.
    if (err instanceof AppError && err.code === "FORBIDDEN") return;
    throw err;
  }
}

/** Acts on what the provider says about a payment. Every path is safe to repeat. */
async function apply(
  organisationId: string,
  actor: SessionUser | null,
  payment: PaymentRow,
  state: PaymentProviderState,
  now: Date,
): Promise<PaymentOutcome> {
  const client = tenantDb(organisationId);
  if (state.providerRef) {
    await client.payment.updateMany({
      where: { id: payment.id, providerRef: null },
      data: { providerRef: state.providerRef },
    });
  }

  if (state.status === "SUCCEEDED") {
    if (!matchesAmount(payment, state)) {
      await transition(organisationId, actor, payment, ["PENDING", "ABANDONED"], {
        status: "FAILED",
        failureReason: MISMATCH,
      });
    } else if (
      await transition(organisationId, actor, payment, ["PENDING", "ABANDONED"], {
        status: "PAID",
        confirmedAt: now,
        failureReason: null,
      })
    ) {
      await assignInvoiceNumber(organisationId, payment.id, now);
    }
  } else if (state.status === "FAILED") {
    await transition(organisationId, actor, payment, ["PENDING"], {
      status: "FAILED",
      failureReason: state.message ?? DECLINED,
    });
  } else if (isStale(payment, now)) {
    await transition(organisationId, actor, payment, ["PENDING"], {
      status: "ABANDONED",
      failureReason: ABANDONED,
    });
  }

  const after = await client.payment.findUniqueOrThrow({
    where: { id: payment.id },
    select: PAYMENT_FIELDS,
  });
  if (after.status === "PAID") await applyToOrganisation(organisationId, actor, after);
  return outcome(after);
}

/**
 * Asks the provider where a payment is and acts on it. A PAID payment only finishes its
 * organisation update if that was cut short; a FAILED one is final. A provider that cannot be
 * reached changes nothing, except that a payment pending too long is abandoned.
 */
async function settle(
  organisationId: string,
  actor: SessionUser | null,
  payment: PaymentRow,
  deps: BillingDeps,
): Promise<PaymentOutcome> {
  const now = deps.now ?? new Date();
  if (payment.status === "PAID") {
    await applyToOrganisation(organisationId, actor, payment);
    return outcome(payment);
  }
  if (payment.status === "FAILED") return outcome(payment);

  const res = await paymentsFor(organisationId, deps).checkStatus(payment.reference);
  if (res.ok) return apply(organisationId, actor, payment, res.data, now);
  if (payment.status === "PENDING" && isStale(payment, now)) {
    await transition(organisationId, actor, payment, ["PENDING"], {
      status: "ABANDONED",
      failureReason: ABANDONED,
    });
  }
  const current = await tenantDb(organisationId).payment.findUniqueOrThrow({
    where: { id: payment.id },
    select: PAYMENT_FIELDS,
  });
  return outcome(current);
}

/**
 * An ADMIN asks to pay for a month of Starter or Growth from a mobile money number. The payment
 * is recorded PENDING, the provider is asked to collect it, and the payer approves on their
 * phone; `checkPayment` (or the provider's callback) settles it. Allowed while read-only.
 */
export async function startPayment(
  actor: SessionUser | null,
  raw: unknown,
  deps: BillingDeps = {},
): Promise<PaymentOutcome> {
  const user = assertCan(actor, "admin.manage");
  const input = parseInput(startPaymentSchema, raw);
  const now = deps.now ?? new Date();
  const organisationId = user.organisationId;
  const client = tenantDb(organisationId);

  const waiting = await client.payment.findFirst({
    where: { status: "PENDING" },
    select: PAYMENT_FIELDS,
  });
  if (waiting) {
    const settled = await settle(organisationId, user, waiting, { ...deps, now });
    if (settled.status === "PENDING") {
      throw new AppError(
        "CONFLICT",
        `A payment is already waiting for approval on the number ending ${waiting.accountMasked.replace(/\*/g, "")}. Approve it on that phone, or try again in a few minutes.`,
      );
    }
  }

  const [org, members, lastPaid] = await Promise.all([
    billingOrganisation(organisationId),
    activeMembers(organisationId),
    lastPaidPayment(client),
  ]);
  if (!org) throw new AppError("NOT_FOUND", "This organisation is no longer available.");
  const priced = quote({ org, plan: input.plan, activeMembers: members, lastPaid, now });
  if (!priced.ok) throw new AppError("CONFLICT", priced.message);

  const payments = paymentsFor(organisationId, deps);
  const random = deps.random ?? (() => randomBytes(4).toString("hex"));
  const payment = await withAudit(
    {
      actor: user,
      asBilling: true,
      entity: "Payment",
      entityId: (p: PaymentRow) => p.id,
      action: "CREATE",
      after: (p: PaymentRow) => ({
        plan: p.plan,
        kind: p.kind,
        seats: p.seats,
        amount: p.amount,
        periodStart: p.periodStart.toISOString(),
        periodEnd: p.periodEnd.toISOString(),
        method: p.method,
        accountMasked: p.accountMasked,
      }),
    },
    () =>
      client.payment.create({
        data: {
          reference: paymentReference(now, random()),
          provider: payments.provider,
          kind: priced.kind,
          plan: priced.plan,
          seats: priced.seats,
          pricePerSeat: priced.pricePerSeat,
          credit: priced.credit,
          amount: priced.amount,
          currency: "ZMW",
          method: "MOBILE_MONEY",
          network: networkOf(input.phone),
          accountMasked: maskMsisdn(input.phone),
          periodStart: priced.periodStart,
          periodEnd: priced.periodEnd,
          requestedById: user.id,
          createdAt: now,
        },
        select: PAYMENT_FIELDS,
      }),
  );

  const asked = await payments.collectMobileMoney({
    reference: payment.reference,
    amount: payment.amount,
    currency: "ZMW",
    accountNumber: input.phone,
    narration: narration(priced.plan, priced.seats),
    callbackUrl: callbackUrl(deps, org.slug),
  });
  if (!asked.ok) {
    const reason =
      asked.error.code === "CONFIG"
        ? "Payments are not set up on this server yet. Contact the BalloCRM team."
        : `The payment provider could not be reached (${asked.error.message}). Nothing was charged; try again.`;
    await transition(organisationId, user, payment, ["PENDING"], {
      status: "FAILED",
      failureReason: reason,
    });
    return { id: payment.id, status: "FAILED", message: reason };
  }
  // The answer to our own request is the provider's word, so it may settle the payment at once.
  return apply(organisationId, user, payment, asked.data, now);
}

/** The Billing tab asks this while a payment waits: the provider is checked each time. */
export async function checkPayment(
  actor: SessionUser | null,
  rawId: unknown,
  deps: BillingDeps = {},
): Promise<PaymentOutcome> {
  const user = assertCan(actor, "admin.manage");
  const id = parseInput(paymentIdSchema, rawId);
  const payment = await tenantDb(user.organisationId).payment.findUnique({
    where: { id },
    select: PAYMENT_FIELDS,
  });
  if (!payment) throw new AppError("NOT_FOUND", "That payment isn't available.");
  return settle(user.organisationId, user, payment, deps);
}

/**
 * A provider callback named this payment: look it up in the organisation the address names and
 * ask the provider for its status. Null when the organisation has no such payment. The
 * callback's own body is never trusted for the outcome.
 */
export async function settleByReference(
  organisationId: string,
  reference: string,
  deps: BillingDeps = {},
): Promise<PaymentOutcome | null> {
  const payment = await tenantDb(organisationId).payment.findUnique({
    where: { reference },
    select: PAYMENT_FIELDS,
  });
  if (!payment) return null;
  return settle(organisationId, null, payment, deps);
}

export type PlanChangeResult = {
  effect: "NOW" | "AT_RENEWAL" | "CANCELLED";
  plan: string;
  nextPlan: string | null;
};

/**
 * Changing plan without paying (see `planChange` in service.ts): at once during a trial; a
 * cheaper plan scheduled for the renewal while a month runs, or that schedule cancelled.
 */
export async function changePlan(
  actor: SessionUser | null,
  raw: unknown,
  now: Date = new Date(),
): Promise<PlanChangeResult> {
  const user = assertCan(actor, "admin.manage");
  const { plan } = parseInput(changePlanSchema, raw);
  const organisationId = user.organisationId;
  const [org, members] = await Promise.all([
    billingOrganisation(organisationId),
    activeMembers(organisationId),
  ]);
  if (!org) throw new AppError("NOT_FOUND", "This organisation is no longer available.");
  const change = planChange({ org, plan, activeMembers: members, now });
  if (!change.ok) throw new AppError("CONFLICT", change.message);

  const saved = await withAudit(
    {
      actor: user,
      entity: "Organisation",
      entityId: organisationId,
      action: "UPDATE",
      before: { plan: org.plan, nextPlan: org.nextPlan },
      after: (o: { plan: string; nextPlan: string | null }) => o,
    },
    () =>
      db.organisation.update({
        where: { id: organisationId },
        data: change.patch,
        select: { plan: true, nextPlan: true },
      }),
  );
  return { effect: change.effect, ...saved };
}
