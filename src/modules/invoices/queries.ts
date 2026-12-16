// invoices module - reads (E21-16). Who sees an invoice follows the account it is for
// (`accountReadFilter`); the organisation boundary is `tenantDb`.

import "server-only";

import { InvoiceStatus, type Prisma } from "@prisma/client";

import type { SessionUser } from "@/lib/auth";
import { getOrganisationLocale } from "@/lib/organisation";
import { accountReadFilter, assertCan, can, canEditRecord } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";
import type { ExportInvoice } from "@/modules/accountingexport/service";
import { quoteLabel } from "@/modules/quotes/service";

import {
  daysOverdue,
  invoiceState,
  invoiceTotalsFor,
  nextInvoiceDue,
  type InvoiceTotals,
} from "./service";
import {
  INVOICE_FILTERS,
  PAGE_SIZE,
  type InvoiceDetail,
  type InvoiceFilter,
  type InvoiceRow,
  type InvoiceSources,
  type InvoicesParams,
  type InvoicesView,
  type NextInvoiceDue,
} from "./types";

const ROW = {
  id: true,
  number: true,
  status: true,
  issueDate: true,
  dueDate: true,
  currency: true,
  subtotal: true,
  tax: true,
  total: true,
  amountPaid: true,
  account: { select: { id: true, name: true, ownerId: true } },
  quote: { select: { number: true, version: true } },
  contract: { select: { title: true } },
} as const;
type RowRecord = Prisma.InvoiceGetPayload<{ select: typeof ROW }>;

function toRow(i: RowRecord, now: Date): InvoiceRow {
  return {
    id: i.id,
    number: i.number,
    account: { id: i.account.id, name: i.account.name },
    status: i.status,
    state: invoiceState(i, now),
    issueDate: i.issueDate,
    dueDate: i.dueDate,
    daysOverdue: daysOverdue(i, now),
    currency: i.currency,
    subtotal: i.subtotal,
    tax: i.tax,
    total: i.total,
    amountPaid: i.amountPaid,
    source: i.quote
      ? `Quote ${quoteLabel(i.quote.number, i.quote.version)}`
      : (i.contract?.title ?? null),
  };
}

export function parseInvoicesParams(
  raw: Record<string, string | string[] | undefined>,
): InvoicesParams {
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
  const filter = one(raw.filter) as InvoiceFilter;
  const page = Number.parseInt(one(raw.page), 10);
  return {
    q: one(raw.q).trim().slice(0, 80),
    filter: INVOICE_FILTERS.includes(filter) ? filter : "all",
    page: Number.isFinite(page) && page > 0 ? page : 1,
  };
}

function filterWhere(filter: InvoiceFilter, now: Date): Prisma.InvoiceWhereInput {
  switch (filter) {
    case "draft":
      return { status: InvoiceStatus.DRAFT };
    case "unpaid":
      return { status: InvoiceStatus.SENT };
    case "overdue":
      // As `isOverdue`: past the end of its due date.
      return { status: InvoiceStatus.SENT, dueDate: { lte: new Date(now.getTime() - 86_400_000) } };
    case "paid":
      return { status: InvoiceStatus.PAID };
    default:
      return {};
  }
}

function listWhere(
  user: SessionUser,
  params: Pick<InvoicesParams, "q" | "filter">,
  now: Date,
): Prisma.InvoiceWhereInput {
  return {
    account: accountReadFilter(user),
    ...filterWhere(params.filter, now),
    ...(params.q
      ? {
          OR: [
            { number: { contains: params.q, mode: "insensitive" } },
            { account: { name: { contains: params.q, mode: "insensitive" } } },
          ],
        }
      : {}),
  };
}

/**
 * Owed, overdue, paid this month and drafts, over the invoices the user may see, and the sent
 * invoice due soonest (said under a quiet month instead of zeros).
 */
export async function getInvoiceTotals(
  user: SessionUser,
  now: Date = new Date(),
): Promise<{ totals: InvoiceTotals; next: NextInvoiceDue | null }> {
  assertCan(user, "records.view");
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const rows = await tenantDb(user.organisationId).invoice.findMany({
    where: {
      account: accountReadFilter(user),
      OR: [
        { status: { in: [InvoiceStatus.DRAFT, InvoiceStatus.SENT] } },
        { status: InvoiceStatus.PAID, paidAt: { gte: monthStart } },
      ],
    },
    select: {
      id: true,
      number: true,
      status: true,
      dueDate: true,
      total: true,
      amountPaid: true,
      paidAt: true,
      account: { select: { name: true } },
    },
  });
  const next = nextInvoiceDue(rows, now);
  return {
    totals: invoiceTotalsFor(rows, now),
    next: next
      ? {
          id: next.id,
          number: next.number,
          account: next.account.name,
          owing: next.total - next.amountPaid,
          dueDate: next.dueDate,
        }
      : null,
  };
}

/** The Invoices page: totals, then the list, filtered and searched, a page at a time. */
export async function getInvoicesView(
  user: SessionUser,
  params: InvoicesParams,
  now: Date = new Date(),
): Promise<InvoicesView> {
  assertCan(user, "records.view");
  const db = tenantDb(user.organisationId);
  const where = listWhere(user, params, now);
  const [{ currency }, { totals, next }, rows, total, grandTotal] = await Promise.all([
    getOrganisationLocale(user.organisationId),
    getInvoiceTotals(user, now),
    db.invoice.findMany({
      where,
      select: ROW,
      orderBy: [{ issueDate: "desc" }, { number: "desc" }],
      skip: (params.page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
    }),
    db.invoice.count({ where }),
    db.invoice.count({ where: { account: accountReadFilter(user) } }),
  ]);
  return {
    currency,
    totals,
    next,
    rows: rows.map((r) => toRow(r, now)),
    q: params.q,
    filter: params.filter,
    page: params.page,
    pages: Math.max(1, Math.ceil(total / PAGE_SIZE)),
    total,
    grandTotal,
    canAdd: can(user, "records.edit"),
  };
}

const DETAIL = {
  ...ROW,
  taxRateBps: true,
  notes: true,
  sentAt: true,
  paidAt: true,
  organisation: { select: { name: true } },
  lines: {
    orderBy: { position: "asc" },
    select: { id: true, description: true, quantity: true, unitPrice: true, amount: true },
  },
  payments: {
    // One key, not a list: `as const` would make a list readonly, which Prisma refuses.
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      amount: true,
      method: true,
      status: true,
      paidAt: true,
      createdAt: true,
      receiptNumber: true,
    },
  },
} as const;

/** One invoice with its lines and payments; null when the user cannot see its account. */
export async function getInvoice(
  user: SessionUser,
  id: string,
  now: Date = new Date(),
): Promise<(InvoiceDetail & { sellerName: string }) | null> {
  assertCan(user, "records.view");
  const invoice = await tenantDb(user.organisationId).invoice.findFirst({
    where: { id: String(id), account: accountReadFilter(user) },
    select: DETAIL,
  });
  if (!invoice) return null;
  return {
    ...toRow(invoice, now),
    taxRateBps: invoice.taxRateBps,
    notes: invoice.notes,
    sentAt: invoice.sentAt,
    paidAt: invoice.paidAt,
    lines: invoice.lines,
    payments: invoice.payments,
    canEdit: canEditRecord(user, invoice.account),
    sellerName: invoice.organisation.name,
  };
}

/** What a new invoice can be raised from: accepted quotes not yet invoiced, signed contracts. */
export async function getInvoiceSources(user: SessionUser): Promise<InvoiceSources> {
  assertCan(user, "records.view");
  const db = tenantDb(user.organisationId);
  const account = accountReadFilter(user);
  const [quotes, contracts] = await Promise.all([
    db.quote.findMany({
      where: {
        status: "ACCEPTED",
        opportunity: { account },
        invoices: { none: { status: { not: InvoiceStatus.VOID } } },
      },
      select: {
        id: true,
        number: true,
        version: true,
        total: true,
        opportunity: { select: { account: { select: { name: true } } } },
      },
      orderBy: { createdAt: "desc" },
      take: 100,
    }),
    db.contract.findMany({
      where: { status: { in: ["SIGNED", "ACTIVE"] }, account },
      select: { id: true, title: true, annualValue: true, account: { select: { name: true } } },
      orderBy: { createdAt: "desc" },
      take: 100,
    }),
  ]);
  return {
    quotes: quotes.map((q) => ({
      id: q.id,
      label: quoteLabel(q.number, q.version),
      account: q.opportunity.account.name,
      total: q.total,
    })),
    contracts: contracts.map((c) => ({
      id: c.id,
      label: c.title,
      account: c.account.name,
      total: c.annualValue,
    })),
  };
}

/** Every invoice the filters match, for the CSV export (capped). */
export async function listInvoicesForExport(
  user: SessionUser,
  params: Pick<InvoicesParams, "q" | "filter">,
  now: Date = new Date(),
): Promise<InvoiceRow[]> {
  assertCan(user, "records.view");
  const rows = await tenantDb(user.organisationId).invoice.findMany({
    where: listWhere(user, params, now),
    select: ROW,
    orderBy: [{ issueDate: "desc" }, { number: "desc" }],
    take: 5000,
  });
  return rows.map((r) => toRow(r, now));
}

/**
 * E21-21: the same invoices with their lines, for the QuickBooks and Sage files. Drafts and
 * void invoices are left out: an accounting package should only get what was really billed.
 */
export async function listInvoicesForAccounting(
  user: SessionUser,
  params: Pick<InvoicesParams, "q" | "filter">,
  now: Date = new Date(),
): Promise<ExportInvoice[]> {
  assertCan(user, "records.view");
  const rows = await tenantDb(user.organisationId).invoice.findMany({
    where: {
      AND: [
        listWhere(user, params, now),
        { status: { in: [InvoiceStatus.SENT, InvoiceStatus.PAID] } },
      ],
    },
    select: {
      number: true,
      issueDate: true,
      dueDate: true,
      currency: true,
      taxRateBps: true,
      tax: true,
      notes: true,
      account: { select: { name: true } },
      lines: {
        orderBy: { position: "asc" },
        select: { description: true, quantity: true, unitPrice: true, amount: true },
      },
    },
    orderBy: [{ issueDate: "asc" }, { number: "asc" }],
    take: 5000,
  });
  return rows.map(({ account, ...r }) => ({ ...r, customer: account.name }));
}

/**
 * An invoice as its PDF needs it, for the customer portal (E21-17): no user, so the caller
 * must already have checked that the portal link may see it (`portalInvoiceId`).
 */
export async function getInvoiceForPortal(
  organisationId: string,
  invoiceId: string,
  now: Date = new Date(),
) {
  const invoice = await tenantDb(organisationId).invoice.findFirst({
    where: { id: invoiceId, status: { in: [InvoiceStatus.SENT, InvoiceStatus.PAID] } },
    select: DETAIL,
  });
  if (!invoice) return null;
  return {
    number: invoice.number,
    sellerName: invoice.organisation.name,
    accountName: invoice.account.name,
    state: invoiceState(invoice, now),
    issueDate: invoice.issueDate,
    dueDate: invoice.dueDate,
    taxRateBps: invoice.taxRateBps,
    subtotal: invoice.subtotal,
    tax: invoice.tax,
    total: invoice.total,
    amountPaid: invoice.amountPaid,
    notes: invoice.notes,
    lines: invoice.lines,
    currency: invoice.currency,
  };
}
