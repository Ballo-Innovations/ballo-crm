// invoices module - writes (E21-16). Each takes the signed-in user explicitly so it can be
// tested against a real database; `actions.ts` wraps them as server actions.
// Order per AGENTS.md: role check -> zod parse -> withAudit.
//
// A payment against an invoice is a CustomerPayment (payments module): marking an invoice paid
// by hand is `recordPayment({ invoiceId })` there, which calls `refreshInvoicePayments` here.

import "server-only";

import { InvoiceStatus, Prisma } from "@prisma/client";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { formatMoney, toMinorUnits } from "@/lib/money";
import { getOrganisationLocale } from "@/lib/organisation";
import { accountReadFilter, assertCan, canEditRecord } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";
import { parseInput } from "@/lib/validation";
import { createNotifications } from "@/modules/notifications/mutations";

import {
  canVoid,
  daysOverdue,
  invoiceNumber,
  invoiceTotals,
  isEditable,
  linesFromContract,
  linesFromQuote,
  reminderDue,
  statusAfterPayments,
  type LineInput,
} from "./service";
import { invoiceChangeSchema, invoiceCreateSchema, invoiceIdSchema } from "./types";

const INVOICE = {
  id: true,
  number: true,
  accountId: true,
  contactId: true,
  quoteId: true,
  contractId: true,
  status: true,
  issueDate: true,
  dueDate: true,
  currency: true,
  taxRateBps: true,
  subtotal: true,
  tax: true,
  total: true,
  amountPaid: true,
} as const;
export type InvoiceRecord = Prisma.InvoiceGetPayload<{ select: typeof INVOICE }>;

const audited = (i: InvoiceRecord) => ({
  number: i.number,
  accountId: i.accountId,
  status: i.status,
  dueDate: i.dueDate.toISOString(),
  total: i.total,
  amountPaid: i.amountPaid,
});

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

async function editableInvoice(user: SessionUser, rawId: unknown): Promise<InvoiceRecord> {
  const id = parseInput(invoiceIdSchema, rawId);
  const invoice = await tenantDb(user.organisationId).invoice.findFirst({
    where: { id, account: accountReadFilter(user) },
    select: INVOICE,
  });
  if (!invoice) throw new AppError("NOT_FOUND", "That invoice isn't available.");
  await editableAccount(user, invoice.accountId);
  return invoice;
}

/** What a new invoice is for and what it bills, from a quote, a contract or the form. */
async function sourceOf(
  user: SessionUser,
  input: {
    quoteId: string | null;
    contractId: string | null;
    accountId: string | null;
    lines?: { description: string; quantity: number; unitPrice: number }[];
  },
  currency: string,
): Promise<{
  accountId: string;
  quoteId: string | null;
  contractId: string | null;
  lines: LineInput[];
}> {
  const client = tenantDb(user.organisationId);
  if (input.quoteId) {
    const quote = await client.quote.findFirst({
      where: { id: input.quoteId, opportunity: { account: accountReadFilter(user) } },
      select: {
        id: true,
        status: true,
        opportunity: { select: { accountId: true } },
        lines: {
          orderBy: { position: "asc" },
          select: { description: true, quantity: true, termMonths: true, total: true },
        },
      },
    });
    if (!quote) throw new AppError("NOT_FOUND", "That quote isn't available.");
    if (quote.status !== "ACCEPTED") {
      throw new AppError("CONFLICT", "Only an accepted quote can be invoiced.", {
        quoteId: "Pick a quote the customer has accepted.",
      });
    }
    const already = await client.invoice.findFirst({
      where: { quoteId: quote.id, status: { not: InvoiceStatus.VOID } },
      select: { number: true },
    });
    if (already) {
      throw new AppError("CONFLICT", `This quote is already on invoice ${already.number}.`, {
        quoteId: `Already on invoice ${already.number}.`,
      });
    }
    return {
      accountId: quote.opportunity.accountId,
      quoteId: quote.id,
      contractId: null,
      lines: linesFromQuote(quote.lines),
    };
  }
  if (input.contractId) {
    const contract = await client.contract.findFirst({
      where: { id: input.contractId, account: accountReadFilter(user) },
      select: { id: true, title: true, status: true, annualValue: true, accountId: true },
    });
    if (!contract) throw new AppError("NOT_FOUND", "That contract isn't available.");
    if (contract.status !== "SIGNED" && contract.status !== "ACTIVE") {
      throw new AppError("CONFLICT", "Only a signed or active contract can be invoiced.", {
        contractId: "Pick a contract that has been signed.",
      });
    }
    return {
      accountId: contract.accountId,
      quoteId: null,
      contractId: contract.id,
      lines: linesFromContract(contract),
    };
  }
  return {
    accountId: input.accountId!,
    quoteId: null,
    contractId: null,
    lines: (input.lines ?? []).map((l) => ({
      description: l.description,
      quantity: l.quantity,
      unitPrice: toMinorUnits(l.unitPrice, currency),
    })),
  };
}

/**
 * Raises a draft invoice from an accepted quote, a signed contract, or by hand. Numbered per
 * organisation and year (INV-2026-0001), retried if two are raised at the same moment. For
 * whoever may edit the account it is for.
 */
export async function createInvoice(
  user: SessionUser,
  raw: unknown,
  now: Date = new Date(),
): Promise<InvoiceRecord> {
  assertCan(user, "records.edit");
  const input = parseInput(invoiceCreateSchema, raw);
  const { currency } = await getOrganisationLocale(user.organisationId);
  const source = await sourceOf(user, input, currency);
  await editableAccount(user, source.accountId);
  if (
    input.dueDate.getTime() < Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  ) {
    throw new AppError("VALIDATION", "The due date cannot be in the past.", {
      dueDate: "Pick today or a later date.",
    });
  }
  const priced = invoiceTotals(source.lines, input.taxRate);
  if (priced.total <= 0) {
    throw new AppError("VALIDATION", "An invoice needs an amount above zero.", {
      lines: "Give at least one line a price.",
    });
  }
  const client = tenantDb(user.organisationId);
  const year = now.getUTCFullYear();
  return withAudit<InvoiceRecord>(
    {
      actor: user,
      entity: "Invoice",
      entityId: (i) => i.id,
      action: "CREATE",
      after: audited,
    },
    async () => {
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const issued = await client.invoice.count({
          where: { number: { startsWith: `INV-${year}-` } },
        });
        try {
          return await client.invoice.create({
            data: {
              number: invoiceNumber(year, issued + 1 + attempt),
              accountId: source.accountId,
              quoteId: source.quoteId,
              contractId: source.contractId,
              issueDate: now,
              dueDate: input.dueDate,
              currency,
              taxRateBps: input.taxRate,
              subtotal: priced.subtotal,
              tax: priced.tax,
              total: priced.total,
              notes: input.notes,
              createdById: user.id,
              lines: {
                create: priced.lines.map((l, position) => ({ ...l, position })),
              },
            },
            select: INVOICE,
          });
        } catch (err) {
          const taken = err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";
          if (!taken) throw err;
        }
      }
      throw new AppError("CONFLICT", "Could not number the invoice. Try again.");
    },
  );
}

/** Changes a draft's lines, tax rate, due date and notes. A sent invoice never changes. */
export async function updateInvoice(
  user: SessionUser,
  rawId: unknown,
  raw: unknown,
): Promise<InvoiceRecord> {
  assertCan(user, "records.edit");
  const before = await editableInvoice(user, rawId);
  if (!isEditable(before.status)) {
    throw new AppError(
      "CONFLICT",
      "A sent invoice cannot be changed. Void it and raise a new one instead.",
    );
  }
  const input = parseInput(invoiceChangeSchema, raw);
  const priced = invoiceTotals(
    input.lines.map((l) => ({
      description: l.description,
      quantity: l.quantity,
      unitPrice: toMinorUnits(l.unitPrice, before.currency),
    })),
    input.taxRate,
  );
  if (priced.total <= 0) {
    throw new AppError("VALIDATION", "An invoice needs an amount above zero.", {
      lines: "Give at least one line a price.",
    });
  }
  const client = tenantDb(user.organisationId);
  return withAudit<InvoiceRecord>(
    {
      actor: user,
      entity: "Invoice",
      entityId: before.id,
      action: "UPDATE",
      before: audited(before),
      after: audited,
    },
    () =>
      client.$transaction(async (tx) => {
        await tx.invoiceLine.deleteMany({ where: { invoiceId: before.id } });
        return tx.invoice.update({
          where: { id: before.id },
          data: {
            dueDate: input.dueDate,
            taxRateBps: input.taxRate,
            notes: input.notes,
            subtotal: priced.subtotal,
            tax: priced.tax,
            total: priced.total,
            lines: { create: priced.lines.map((l, position) => ({ ...l, position })) },
          },
          select: INVOICE,
        });
      }),
  );
}

async function move(
  user: SessionUser,
  before: InvoiceRecord,
  data: Prisma.InvoiceUpdateInput,
): Promise<InvoiceRecord> {
  return withAudit<InvoiceRecord>(
    {
      actor: user,
      entity: "Invoice",
      entityId: before.id,
      action: "UPDATE",
      before: audited(before),
      after: audited,
    },
    () =>
      tenantDb(user.organisationId).invoice.update({
        where: { id: before.id },
        data,
        select: INVOICE,
      }),
  );
}

/** Marks a draft as sent to the customer: from now it can be paid, and can no longer change. */
export async function sendInvoice(
  user: SessionUser,
  rawId: unknown,
  now: Date = new Date(),
): Promise<InvoiceRecord> {
  assertCan(user, "records.edit");
  const before = await editableInvoice(user, rawId);
  if (before.status !== InvoiceStatus.DRAFT) {
    throw new AppError("CONFLICT", "This invoice has already been sent.");
  }
  return move(user, before, { status: InvoiceStatus.SENT, sentAt: now });
}

/** Voids a draft or a sent invoice that has taken no payment. A paid one stays. */
export async function voidInvoice(
  user: SessionUser,
  rawId: unknown,
  now: Date = new Date(),
): Promise<InvoiceRecord> {
  assertCan(user, "records.edit");
  const before = await editableInvoice(user, rawId);
  if (!canVoid(before.status)) {
    throw new AppError(
      "CONFLICT",
      before.status === InvoiceStatus.PAID
        ? "A paid invoice cannot be voided."
        : "This invoice is already void.",
    );
  }
  if (before.amountPaid > 0) {
    throw new AppError(
      "CONFLICT",
      "This invoice has taken a payment, so it cannot be voided. Remove the payment first.",
    );
  }
  return move(user, before, { status: InvoiceStatus.VOID, voidedAt: now });
}

/** Deletes a draft that was never sent. */
export async function deleteInvoice(user: SessionUser, rawId: unknown): Promise<void> {
  assertCan(user, "records.edit");
  const before = await editableInvoice(user, rawId);
  if (before.status !== InvoiceStatus.DRAFT) {
    throw new AppError("CONFLICT", "Only a draft can be deleted. Void a sent invoice instead.");
  }
  await withAudit(
    {
      actor: user,
      entity: "Invoice",
      entityId: before.id,
      action: "DELETE",
      before: audited(before),
      after: null,
    },
    () =>
      tenantDb(user.organisationId).invoice.delete({
        where: { id: before.id },
        select: { id: true },
      }),
  );
}

/**
 * Counts the PAID payments against an invoice again and sets what follows: paid in full makes
 * it PAID, less than that (a payment was removed) makes it SENT again. Called by the payments
 * module whenever a payment against the invoice is confirmed, recorded or removed. Audited
 * with no actor when the provider's callback caused it.
 */
export async function refreshInvoicePayments(
  organisationId: string,
  invoiceId: string,
  now: Date = new Date(),
): Promise<void> {
  const client = tenantDb(organisationId);
  const invoice = await client.invoice.findFirst({ where: { id: invoiceId }, select: INVOICE });
  if (!invoice) return;
  const sum = await client.customerPayment.aggregate({
    where: { invoiceId, status: "PAID" },
    _sum: { amount: true },
  });
  const next = statusAfterPayments(invoice, sum._sum.amount ?? 0);
  if (next.amountPaid === invoice.amountPaid && next.status === invoice.status) return;
  await withAudit<InvoiceRecord>(
    {
      actor: null,
      organisationId,
      entity: "Invoice",
      entityId: invoice.id,
      action: "UPDATE",
      before: audited(invoice),
      after: audited,
    },
    () =>
      client.invoice.update({
        where: { id: invoice.id },
        data: {
          amountPaid: next.amountPaid,
          status: next.status,
          paidAt: next.status === InvoiceStatus.PAID ? now : null,
        },
        select: INVOICE,
      }),
  );
}

/**
 * The nightly reminder: the owner of each account with an overdue invoice is told, at most once
 * a week per invoice. Returns how many reminders were written.
 */
export async function runInvoiceReminders(organisationId: string, now: Date = new Date()) {
  const client = tenantDb(organisationId);
  const sent = await client.invoice.findMany({
    where: { status: InvoiceStatus.SENT, dueDate: { lt: now } },
    select: {
      ...INVOICE,
      lastReminderAt: true,
      account: { select: { name: true, ownerId: true } },
    },
  });
  const due = sent.filter((i) => reminderDue(i, now));
  if (!due.length) return 0;
  const written = await createNotifications(
    organisationId,
    due.map((i) => {
      const days = daysOverdue(i, now);
      return {
        userId: i.account.ownerId,
        kind: "INVOICE_OVERDUE" as const,
        title: `Invoice ${i.number} is overdue`,
        body: `${i.account.name} owes ${formatMoney(i.total - i.amountPaid, i.currency)}, ${days} ${days === 1 ? "day" : "days"} past its due date.`,
        href: `/invoices?open=${i.id}`,
      };
    }),
    null,
  );
  await client.invoice.updateMany({
    where: { id: { in: due.map((i) => i.id) } },
    data: { lastReminderAt: now },
  });
  return written;
}
