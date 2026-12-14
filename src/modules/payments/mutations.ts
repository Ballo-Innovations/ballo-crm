// payments module - writes (E21-15). Each takes the signed-in user explicitly so it can be
// tested against a real database; `actions.ts` wraps them as server actions.
// Order per AGENTS.md: role check -> zod parse -> withAudit.

import "server-only";

import { randomBytes } from "node:crypto";

import { PaymentStatus, PledgeStatus, Prisma } from "@prisma/client";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { db as platformDb } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { AppError } from "@/lib/errors";
import { DEFAULT_CURRENCY, toMinorUnits } from "@/lib/money";
import { getOrganisationLocale } from "@/lib/organisation";
import { accountReadFilter, assertCan, canEditRecord } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";
import { parseInput } from "@/lib/validation";
import { isStale, maskMsisdn, matchesAmount, networkOf } from "@/modules/billing/service";
import { getAdapter } from "@/modules/integrations/registry";
import type { PaymentProviderState, SafeAdapter } from "@/modules/integrations/types";
import { refreshInvoicePayments } from "@/modules/invoices/mutations";

import {
  afterPayment,
  collectionNarration,
  collectionReference,
  isWholeMainUnits,
  MANUAL_PROVIDER,
  MOBILE_MONEY,
  receiptNumber,
} from "./service";
import {
  collectSchema,
  paymentIdSchema,
  pledgeChangeSchema,
  pledgeInputSchema,
  pledgeStatusSchema,
  recordPaymentSchema,
  type CollectionOutcome,
} from "./types";

export type PaymentsPort = Pick<
  SafeAdapter<"payments">,
  "provider" | "collectMobileMoney" | "checkStatus"
>;

/** What tests replace: the provider, the clock and the random part of a reference. */
export type PaymentDeps = {
  payments?: PaymentsPort;
  now?: Date;
  random?: () => string;
  /** The app's public address, for the provider's callback. Defaults to NEXTAUTH_URL. */
  appUrl?: string | null;
};

const DECLINED = "The payment was declined on the phone, or the wallet had too little money.";
const ABANDONED = "The payment was not approved on the phone in time.";
const MISMATCH =
  "The provider reported a different amount, so the payment was not counted. Check with the payer.";

const PLEDGE = {
  id: true,
  accountId: true,
  contactId: true,
  purpose: true,
  amount: true,
  frequency: true,
  startDate: true,
  nextDueAt: true,
  phone: true,
  status: true,
} as const;
type PledgeRecord = Prisma.PledgeGetPayload<{ select: typeof PLEDGE }>;

const PAYMENT = {
  id: true,
  accountId: true,
  pledgeId: true,
  invoiceId: true,
  reference: true,
  amount: true,
  currency: true,
  status: true,
  failureReason: true,
  receiptNumber: true,
  createdAt: true,
} as const;
type PaymentRecord = Prisma.CustomerPaymentGetPayload<{ select: typeof PAYMENT }>;

const outcome = (p: PaymentRecord): CollectionOutcome => ({
  id: p.id,
  status: p.status,
  message: p.failureReason,
  receiptNumber: p.receiptNumber,
});

function paymentsFor(organisationId: string, deps: PaymentDeps): PaymentsPort {
  return deps.payments ?? getAdapter("payments", { organisationId });
}

function callbackUrl(deps: PaymentDeps, slug: string): string | undefined {
  let base = deps.appUrl;
  if (base === undefined) {
    try {
      base = getEnv().NEXTAUTH_URL;
    } catch {
      base = null;
    }
  }
  if (!base) return undefined;
  return `${base.replace(/\/+$/, "")}/api/v1/webhooks/lipila?org=${encodeURIComponent(slug)}`;
}

/** An account the user may see and change, or the refusal that says which it is not. */
async function editableAccount(user: SessionUser, accountId: string) {
  const account = await tenantDb(user.organisationId).account.findFirst({
    where: { id: accountId, ...accountReadFilter(user) },
    select: { id: true, name: true, ownerId: true },
  });
  if (!account) throw new AppError("NOT_FOUND", "That record isn't available.");
  if (!canEditRecord(user, account)) {
    throw new AppError("FORBIDDEN", `Only ${account.name}'s owner or a manager can do this.`);
  }
  return account;
}

async function contactOf(user: SessionUser, accountId: string, contactId: string | null) {
  if (!contactId) return null;
  const contact = await tenantDb(user.organisationId).contact.findFirst({
    where: { id: contactId, accountId },
    select: { id: true },
  });
  if (!contact) {
    throw new AppError("VALIDATION", "That person is not on this record.", {
      contactId: "Pick a person from this record.",
    });
  }
  return contact.id;
}

async function editablePledge(user: SessionUser, rawId: unknown): Promise<PledgeRecord> {
  const id = parseInput(paymentIdSchema, rawId);
  const pledge = await tenantDb(user.organisationId).pledge.findFirst({
    where: { id, account: accountReadFilter(user) },
    select: PLEDGE,
  });
  if (!pledge) throw new AppError("NOT_FOUND", "That pledge isn't available.");
  await editableAccount(user, pledge.accountId);
  return pledge;
}

const auditPledge = (p: PledgeRecord) => ({
  accountId: p.accountId,
  purpose: p.purpose,
  amount: p.amount,
  frequency: p.frequency,
  nextDueAt: p.nextDueAt?.toISOString() ?? null,
  status: p.status,
  hasPhone: Boolean(p.phone),
});

// ---------- Pledges ----------

/**
 * Records what someone agreed to give or pay, and how often. For whoever may edit the account
 * it is for. The first payment is due on the start date.
 */
export async function createPledge(user: SessionUser, raw: unknown): Promise<PledgeRecord> {
  assertCan(user, "records.edit");
  const input = parseInput(pledgeInputSchema, raw);
  const account = await editableAccount(user, input.accountId);
  const contactId = await contactOf(user, account.id, input.contactId);
  const { currency } = await getOrganisationLocale(user.organisationId);
  return withAudit<PledgeRecord>(
    {
      actor: user,
      entity: "Pledge",
      entityId: (p) => p.id,
      action: "CREATE",
      after: auditPledge,
    },
    () =>
      tenantDb(user.organisationId).pledge.create({
        data: {
          accountId: account.id,
          contactId,
          purpose: input.purpose,
          amount: toMinorUnits(input.amount, currency),
          frequency: input.frequency,
          startDate: input.startDate,
          nextDueAt: input.startDate,
          phone: input.phone,
          createdById: user.id,
        },
        select: PLEDGE,
      }),
  );
}

/** Changes what a pledge is for, its amount, how often, the next due date or the number. */
export async function updatePledge(
  user: SessionUser,
  rawId: unknown,
  raw: unknown,
): Promise<PledgeRecord> {
  assertCan(user, "records.edit");
  const before = await editablePledge(user, rawId);
  const input = parseInput(pledgeChangeSchema, raw);
  const { currency } = await getOrganisationLocale(user.organisationId);
  return withAudit<PledgeRecord>(
    {
      actor: user,
      entity: "Pledge",
      entityId: before.id,
      action: "UPDATE",
      before: auditPledge(before),
      after: auditPledge,
    },
    () =>
      tenantDb(user.organisationId).pledge.update({
        where: { id: before.id },
        data: {
          purpose: input.purpose,
          amount: toMinorUnits(input.amount, currency),
          frequency: input.frequency,
          // A blank number keeps the one on file: the form never shows it in full.
          ...(input.phone ? { phone: input.phone } : {}),
          ...(input.nextDueAt !== undefined && before.status !== PledgeStatus.ENDED
            ? { nextDueAt: input.nextDueAt }
            : {}),
        },
        select: PLEDGE,
      }),
  );
}

/**
 * Pauses, resumes or ends a pledge. Ended has no next due date; resumed is due again from its
 * old date, or from today when that has passed or was never set.
 */
export async function setPledgeStatus(
  user: SessionUser,
  rawId: unknown,
  rawStatus: unknown,
  now: Date = new Date(),
): Promise<PledgeRecord> {
  assertCan(user, "records.edit");
  const before = await editablePledge(user, rawId);
  const status = parseInput(pledgeStatusSchema, rawStatus);
  if (status === before.status) return before;
  const nextDueAt =
    status === PledgeStatus.ENDED
      ? null
      : status === PledgeStatus.ACTIVE
        ? before.nextDueAt && before.nextDueAt > now
          ? before.nextDueAt
          : now
        : before.nextDueAt;
  return withAudit<PledgeRecord>(
    {
      actor: user,
      entity: "Pledge",
      entityId: before.id,
      action: "UPDATE",
      before: auditPledge(before),
      after: auditPledge,
    },
    () =>
      tenantDb(user.organisationId).pledge.update({
        where: { id: before.id },
        data: { status, nextDueAt },
        select: PLEDGE,
      }),
  );
}

/** Deletes a pledge nothing was ever paid or requested against; otherwise end it instead. */
export async function deletePledge(user: SessionUser, rawId: unknown): Promise<void> {
  assertCan(user, "records.edit");
  const before = await editablePledge(user, rawId);
  const used = await tenantDb(user.organisationId).customerPayment.count({
    where: { pledgeId: before.id },
  });
  if (used > 0) {
    throw new AppError(
      "CONFLICT",
      "This pledge has payments against it, so it cannot be deleted. End it instead.",
    );
  }
  await withAudit(
    {
      actor: user,
      entity: "Pledge",
      entityId: before.id,
      action: "DELETE",
      before: auditPledge(before),
      after: null,
    },
    () =>
      tenantDb(user.organisationId).pledge.delete({
        where: { id: before.id },
        select: { id: true },
      }),
  );
}

// ---------- Payments ----------

/**
 * Moves a payment from one of `from` to a new status and audits it, or does nothing when another
 * request moved it first. True when this call made the change.
 */
async function transition(
  organisationId: string,
  actor: SessionUser | null,
  payment: Pick<PaymentRecord, "id" | "status">,
  from: PaymentStatus[],
  data: Prisma.CustomerPaymentUpdateManyMutationInput & { status: PaymentStatus },
): Promise<boolean> {
  const changed = await tenantDb(organisationId).customerPayment.updateMany({
    where: { id: payment.id, status: { in: from } },
    data,
  });
  if (changed.count === 0) return false;
  await withAudit(
    {
      actor,
      organisationId,
      entity: "CustomerPayment",
      entityId: payment.id,
      action: "UPDATE",
      before: { status: payment.status },
      after: { status: data.status, failureReason: data.failureReason ?? null },
    },
    async () => null,
  );
  return true;
}

/** The next receipt number of the year, retried if two confirmations race for it. */
async function assignReceiptNumber(organisationId: string, paymentId: string, now: Date) {
  const client = tenantDb(organisationId);
  const year = now.getUTCFullYear();
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const issued = await client.customerPayment.count({
      where: { receiptNumber: { startsWith: `RCT-${year}-` } },
    });
    const number = receiptNumber(year, issued + 1 + attempt);
    try {
      await client.customerPayment.update({
        where: { id: paymentId },
        data: { receiptNumber: number },
        select: { id: true },
      });
      return number;
    } catch (err) {
      const taken = err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";
      if (!taken) throw err;
    }
  }
  return null;
}

/**
 * What a payment that has just become PAID changes: it gets its receipt number, its pledge's
 * due date moves on one period (a one-off ends) and its invoice counts it. Called once, by the
 * request that made the PENDING to PAID change.
 */
async function onPaid(organisationId: string, payment: PaymentRecord, paidAt: Date) {
  const client = tenantDb(organisationId);
  await assignReceiptNumber(organisationId, payment.id, paidAt);
  if (payment.pledgeId) {
    const pledge = await client.pledge.findFirst({
      where: { id: payment.pledgeId },
      select: PLEDGE,
    });
    if (pledge) {
      await client.pledge.update({
        where: { id: pledge.id },
        data: afterPayment(pledge, paidAt),
        select: { id: true },
      });
    }
  }
  if (payment.invoiceId) await refreshInvoicePayments(organisationId, payment.invoiceId, paidAt);
}

/** Acts on what the provider says about a payment. Every path is safe to repeat. */
async function apply(
  organisationId: string,
  actor: SessionUser | null,
  payment: PaymentRecord,
  state: PaymentProviderState,
  now: Date,
): Promise<CollectionOutcome> {
  const client = tenantDb(organisationId);
  if (state.providerRef) {
    await client.customerPayment.updateMany({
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
        paidAt: now,
        failureReason: null,
      })
    ) {
      await onPaid(organisationId, payment, now);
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
  return outcome(
    await client.customerPayment.findUniqueOrThrow({ where: { id: payment.id }, select: PAYMENT }),
  );
}

/**
 * Asks the provider where a payment is and acts on it. PAID and FAILED are final. A provider
 * that cannot be reached changes nothing, except that a request pending too long is abandoned.
 */
async function settle(
  organisationId: string,
  actor: SessionUser | null,
  payment: PaymentRecord,
  deps: PaymentDeps,
): Promise<CollectionOutcome> {
  const now = deps.now ?? new Date();
  if (payment.status === "PAID" || payment.status === "FAILED") return outcome(payment);
  const res = await paymentsFor(organisationId, deps).checkStatus(payment.reference);
  if (res.ok) return apply(organisationId, actor, payment, res.data, now);
  if (payment.status === "PENDING" && isStale(payment, now)) {
    await transition(organisationId, actor, payment, ["PENDING"], {
      status: "ABANDONED",
      failureReason: ABANDONED,
    });
  }
  return outcome(
    await tenantDb(organisationId).customerPayment.findUniqueOrThrow({
      where: { id: payment.id },
      select: PAYMENT,
    }),
  );
}

/** What a payment is against, worked out from a pledge, an invoice or the form itself. */
async function paymentTarget(
  user: SessionUser,
  input: {
    pledgeId: string | null;
    invoiceId: string | null;
    accountId: string | null;
    purpose?: string;
    amount?: number;
  },
  currency: string,
): Promise<{
  accountId: string;
  contactId: string | null;
  pledge: PledgeRecord | null;
  invoiceId: string | null;
  purpose: string;
  amount: number;
}> {
  const client = tenantDb(user.organisationId);
  const typed = input.amount === undefined ? null : toMinorUnits(input.amount, currency);
  if (input.pledgeId) {
    const pledge = await editablePledge(user, input.pledgeId);
    if (pledge.status === PledgeStatus.ENDED) {
      throw new AppError("CONFLICT", "This pledge has ended. Start a new one to collect again.");
    }
    return {
      accountId: pledge.accountId,
      contactId: pledge.contactId,
      pledge,
      invoiceId: null,
      purpose: input.purpose ?? pledge.purpose,
      amount: typed ?? pledge.amount,
    };
  }
  if (input.invoiceId) {
    const invoice = await client.invoice.findFirst({
      where: { id: input.invoiceId, account: accountReadFilter(user) },
      select: {
        id: true,
        number: true,
        accountId: true,
        contactId: true,
        status: true,
        total: true,
        amountPaid: true,
      },
    });
    if (!invoice) throw new AppError("NOT_FOUND", "That invoice isn't available.");
    await editableAccount(user, invoice.accountId);
    if (invoice.status !== "SENT") {
      throw new AppError(
        "CONFLICT",
        invoice.status === "PAID"
          ? "This invoice is already paid."
          : "Only a sent invoice can take a payment. Send it first.",
      );
    }
    const owing = invoice.total - invoice.amountPaid;
    const amount = typed ?? owing;
    if (amount > owing) {
      throw new AppError("VALIDATION", "That is more than the invoice still owes.", {
        amount: "Enter the balance or less.",
      });
    }
    return {
      accountId: invoice.accountId,
      contactId: invoice.contactId,
      pledge: null,
      invoiceId: invoice.id,
      purpose: input.purpose ?? `Invoice ${invoice.number}`,
      amount,
    };
  }
  const account = await editableAccount(user, input.accountId!);
  return {
    accountId: account.id,
    contactId: null,
    pledge: null,
    invoiceId: null,
    purpose: input.purpose!,
    amount: typed!,
  };
}

/**
 * Asks the payer to approve a payment on their phone (mobile money, through the provider). The
 * payment is recorded PENDING and settles by `checkCollection` or the provider's callback. One
 * request at a time per pledge or invoice. Kwacha only, whole kwacha only: what the provider
 * takes.
 */
export async function requestCollection(
  actor: SessionUser | null,
  raw: unknown,
  deps: PaymentDeps = {},
): Promise<CollectionOutcome> {
  const user = assertCan(actor, "records.edit");
  const input = parseInput(collectSchema, raw);
  const now = deps.now ?? new Date();
  const organisationId = user.organisationId;
  const client = tenantDb(organisationId);
  const { currency } = await getOrganisationLocale(organisationId);
  if (currency !== DEFAULT_CURRENCY) {
    throw new AppError(
      "CONFLICT",
      `Mobile money requests are in kwacha, and your records are in ${currency}. Record the payment by hand instead.`,
    );
  }
  const target = await paymentTarget(user, input, currency);
  const phone = input.phone ?? target.pledge?.phone ?? null;
  if (!phone) {
    throw new AppError("VALIDATION", "Enter the mobile money number to request it from.", {
      phone: "Enter an MTN, Airtel or Zamtel number, like 0971234567.",
    });
  }
  if (!isWholeMainUnits(target.amount)) {
    throw new AppError("VALIDATION", "Mobile money takes whole kwacha, with no ngwee.", {
      amount: "Enter a whole amount, like 250.",
    });
  }

  const waiting = await client.customerPayment.findFirst({
    where: {
      status: "PENDING",
      ...(target.pledge
        ? { pledgeId: target.pledge.id }
        : target.invoiceId
          ? { invoiceId: target.invoiceId }
          : { accountId: target.accountId, pledgeId: null, invoiceId: null }),
    },
    select: PAYMENT,
  });
  if (waiting) {
    const settled = await settle(organisationId, user, waiting, { ...deps, now });
    if (settled.status === "PENDING") {
      throw new AppError(
        "CONFLICT",
        "A request is already waiting for approval on the payer's phone. Try again in a few minutes.",
      );
    }
  }

  const org = await platformDb.organisation.findUnique({
    where: { id: organisationId },
    select: { name: true, slug: true },
  });
  if (!org) throw new AppError("NOT_FOUND", "This organisation is no longer available.");
  const payments = paymentsFor(organisationId, deps);
  const random = deps.random ?? (() => randomBytes(4).toString("hex"));
  const payment = await withAudit<PaymentRecord>(
    {
      actor: user,
      entity: "CustomerPayment",
      entityId: (p) => p.id,
      action: "CREATE",
      after: (p: PaymentRecord) => ({
        accountId: p.accountId,
        pledgeId: p.pledgeId,
        invoiceId: p.invoiceId,
        amount: p.amount,
        method: MOBILE_MONEY,
        accountMasked: maskMsisdn(phone),
      }),
    },
    () =>
      client.customerPayment.create({
        data: {
          accountId: target.accountId,
          contactId: target.contactId,
          pledgeId: target.pledge?.id ?? null,
          invoiceId: target.invoiceId,
          reference: collectionReference(now, random()),
          provider: payments.provider,
          purpose: target.purpose,
          amount: target.amount,
          currency,
          method: MOBILE_MONEY,
          network: networkOf(phone),
          accountMasked: maskMsisdn(phone),
          requestedById: user.id,
          createdAt: now,
        },
        select: PAYMENT,
      }),
  );
  // A pledge with no number keeps the one that was just used, for next time.
  if (target.pledge && !target.pledge.phone) {
    await client.pledge.update({
      where: { id: target.pledge.id },
      data: { phone },
      select: { id: true },
    });
  }

  const asked = await payments.collectMobileMoney({
    reference: payment.reference,
    amount: payment.amount,
    currency: "ZMW",
    accountNumber: phone,
    narration: collectionNarration(org.name, target.purpose),
    callbackUrl: callbackUrl(deps, org.slug),
  });
  if (!asked.ok) {
    const reason =
      asked.error.code === "CONFIG"
        ? "Mobile money is not set up on this server yet. Record the payment by hand, or contact the BalloCRM team."
        : `The payment provider could not be reached (${asked.error.message}). Nothing was charged; try again.`;
    await transition(organisationId, user, payment, ["PENDING"], {
      status: "FAILED",
      failureReason: reason,
    });
    return { id: payment.id, status: "FAILED", message: reason, receiptNumber: null };
  }
  return apply(organisationId, user, payment, asked.data, now);
}

/** The screen asks this while a request waits: the provider is checked each time. */
export async function checkCollection(
  actor: SessionUser | null,
  rawId: unknown,
  deps: PaymentDeps = {},
): Promise<CollectionOutcome> {
  const user = assertCan(actor, "records.view");
  const id = parseInput(paymentIdSchema, rawId);
  const payment = await tenantDb(user.organisationId).customerPayment.findFirst({
    where: { id, account: accountReadFilter(user) },
    select: PAYMENT,
  });
  if (!payment) throw new AppError("NOT_FOUND", "That payment isn't available.");
  return settle(user.organisationId, user, payment, deps);
}

/**
 * A provider callback named this payment: look it up in the organisation the address names and
 * ask the provider for its status. Null when the organisation has no such customer payment. The
 * callback's own body is never trusted for the outcome.
 */
export async function settleCollectionByReference(
  organisationId: string,
  reference: string,
  deps: PaymentDeps = {},
): Promise<CollectionOutcome | null> {
  const payment = await tenantDb(organisationId).customerPayment.findUnique({
    where: { reference },
    select: PAYMENT,
  });
  if (!payment) return null;
  return settle(organisationId, null, payment, deps);
}

/**
 * Records a payment received another way (cash, bank transfer): paid at once, with a receipt
 * number. Counts against its pledge or invoice exactly as a mobile money payment does.
 */
export async function recordPayment(
  actor: SessionUser | null,
  raw: unknown,
  deps: Pick<PaymentDeps, "now" | "random"> = {},
): Promise<CollectionOutcome> {
  const user = assertCan(actor, "records.edit");
  const input = parseInput(recordPaymentSchema, raw);
  const now = deps.now ?? new Date();
  if (input.paidOn.getTime() > now.getTime()) {
    throw new AppError("VALIDATION", "A payment cannot be dated in the future.", {
      paidOn: "Pick today or an earlier date.",
    });
  }
  const organisationId = user.organisationId;
  const { currency } = await getOrganisationLocale(organisationId);
  const target = await paymentTarget(user, input, currency);
  const random = deps.random ?? (() => randomBytes(4).toString("hex"));
  const payment = await withAudit<PaymentRecord>(
    {
      actor: user,
      entity: "CustomerPayment",
      entityId: (p) => p.id,
      action: "CREATE",
      after: (p: PaymentRecord) => ({
        accountId: p.accountId,
        pledgeId: p.pledgeId,
        invoiceId: p.invoiceId,
        amount: p.amount,
        method: input.method,
        status: p.status,
      }),
    },
    () =>
      tenantDb(organisationId).customerPayment.create({
        data: {
          accountId: target.accountId,
          contactId: target.contactId,
          pledgeId: target.pledge?.id ?? null,
          invoiceId: target.invoiceId,
          reference: collectionReference(now, random()),
          provider: MANUAL_PROVIDER,
          purpose: target.purpose,
          amount: target.amount,
          currency,
          method: input.method,
          status: PaymentStatus.PAID,
          paidAt: input.paidOn,
          requestedById: user.id,
          createdAt: now,
        },
        select: PAYMENT,
      }),
  );
  await onPaid(organisationId, payment, input.paidOn);
  return outcome(
    await tenantDb(organisationId).customerPayment.findUniqueOrThrow({
      where: { id: payment.id },
      select: PAYMENT,
    }),
  );
}

/**
 * Removes a payment recorded by hand by mistake (never one the provider confirmed). Its invoice
 * is counted again; its pledge's due date is left where it is for the owner to set.
 */
export async function deleteManualPayment(
  actor: SessionUser | null,
  rawId: unknown,
): Promise<void> {
  const user = assertCan(actor, "records.edit");
  const id = parseInput(paymentIdSchema, rawId);
  const client = tenantDb(user.organisationId);
  const payment = await client.customerPayment.findFirst({
    where: { id, account: accountReadFilter(user) },
    select: { ...PAYMENT, provider: true, purpose: true },
  });
  if (!payment) throw new AppError("NOT_FOUND", "That payment isn't available.");
  await editableAccount(user, payment.accountId);
  if (payment.provider !== MANUAL_PROVIDER) {
    throw new AppError(
      "CONFLICT",
      "A mobile money payment is the provider's record and cannot be removed here.",
    );
  }
  await withAudit(
    {
      actor: user,
      entity: "CustomerPayment",
      entityId: payment.id,
      action: "DELETE",
      before: {
        accountId: payment.accountId,
        amount: payment.amount,
        purpose: payment.purpose,
        receiptNumber: payment.receiptNumber,
      },
      after: null,
    },
    () => client.customerPayment.delete({ where: { id: payment.id }, select: { id: true } }),
  );
  if (payment.invoiceId) await refreshInvoicePayments(user.organisationId, payment.invoiceId);
}
