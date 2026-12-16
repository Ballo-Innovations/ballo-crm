// payments module - reads (E21-15). Who sees a pledge or a payment follows the account it is
// for (`accountReadFilter`); the organisation boundary is `tenantDb`.

import "server-only";

import { PaymentStatus, type Prisma } from "@prisma/client";

import type { SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { DEFAULT_CURRENCY } from "@/lib/money";
import { getOrganisationLocale } from "@/lib/organisation";
import { accountReadFilter, assertCan, can, canEditRecord } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";
import type { ExportPayment } from "@/modules/accountingexport/service";
import { maskMsisdn } from "@/modules/billing/service";

import {
  dueState,
  methodLabel,
  nextCollection,
  paymentTotals,
  statementOf,
  type PaymentTotals,
} from "./service";
import {
  PAGE_SIZE,
  type NextCollection,
  type PaymentRow,
  type PaymentsParams,
  type PaymentsTab,
  type PaymentsView,
  type PledgeDetail,
  type PledgeRow,
} from "./types";

const PLEDGE = {
  id: true,
  purpose: true,
  amount: true,
  frequency: true,
  startDate: true,
  nextDueAt: true,
  phone: true,
  status: true,
  account: { select: { id: true, name: true, ownerId: true } },
  contact: { select: { id: true, firstName: true, lastName: true } },
} as const;
type PledgeRecord = Prisma.PledgeGetPayload<{ select: typeof PLEDGE }>;

const PAYMENT = {
  id: true,
  purpose: true,
  amount: true,
  currency: true,
  method: true,
  status: true,
  failureReason: true,
  receiptNumber: true,
  reference: true,
  accountMasked: true,
  pledgeId: true,
  invoiceId: true,
  createdAt: true,
  paidAt: true,
  account: { select: { id: true, name: true } },
} as const;
type PaymentRecord = Prisma.CustomerPaymentGetPayload<{ select: typeof PAYMENT }>;

const toPayment = (p: PaymentRecord): PaymentRow => ({ ...p });

function toPledge(
  user: SessionUser,
  p: PledgeRecord,
  paid: { amount: number; count: number } | undefined,
  now: Date,
): PledgeRow {
  return {
    id: p.id,
    account: { id: p.account.id, name: p.account.name },
    contact: p.contact
      ? { id: p.contact.id, name: `${p.contact.firstName} ${p.contact.lastName}`.trim() }
      : null,
    purpose: p.purpose,
    amount: p.amount,
    frequency: p.frequency,
    startDate: p.startDate,
    nextDueAt: p.nextDueAt,
    phoneMasked: p.phone ? maskMsisdn(p.phone) : null,
    hasPhone: Boolean(p.phone),
    status: p.status,
    due: dueState(p, now),
    paid: paid?.amount ?? 0,
    payments: paid?.count ?? 0,
    canEdit: canEditRecord(user, p.account),
  };
}

export function parsePaymentsParams(
  raw: Record<string, string | string[] | undefined>,
): PaymentsParams {
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
  const tab: PaymentsTab = one(raw.tab) === "payments" ? "payments" : "pledges";
  const page = Number.parseInt(one(raw.page), 10);
  return {
    tab,
    q: one(raw.q).trim().slice(0, 80),
    page: Number.isFinite(page) && page > 0 ? page : 1,
    account: one(raw.account).trim().slice(0, 60) || null,
  };
}

/** Paid totals per pledge, for the pledges on one page. */
async function paidByPledge(user: SessionUser, ids: string[]) {
  if (!ids.length) return new Map<string, { amount: number; count: number }>();
  const groups = await tenantDb(user.organisationId).customerPayment.groupBy({
    by: ["pledgeId"],
    where: { pledgeId: { in: ids }, status: "PAID" },
    _sum: { amount: true },
    _count: { _all: true },
  });
  return new Map(
    groups.map((g) => [g.pledgeId!, { amount: g._sum.amount ?? 0, count: g._count._all }]),
  );
}

/**
 * The figures above the lists, over what the user may see, and the next payment still to fall
 * due (said under a quiet month instead of zeros).
 */
export async function getPaymentTotals(
  user: SessionUser,
  now: Date = new Date(),
  accountId: string | null = null,
): Promise<{ totals: PaymentTotals; next: NextCollection | null }> {
  assertCan(user, "records.view");
  const db = tenantDb(user.organisationId);
  const account = { ...accountReadFilter(user), ...(accountId ? { id: accountId } : {}) };
  const since = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  const [payments, pledges] = await Promise.all([
    db.customerPayment.findMany({
      where: {
        account,
        OR: [{ status: "PENDING" }, { status: "PAID", paidAt: { gte: since } }],
      },
      select: { status: true, amount: true, paidAt: true },
    }),
    db.pledge.findMany({
      where: { account, status: "ACTIVE" },
      select: {
        id: true,
        purpose: true,
        status: true,
        amount: true,
        nextDueAt: true,
        account: { select: { name: true } },
      },
    }),
  ]);
  const next = nextCollection(pledges, now);
  return {
    totals: paymentTotals({ payments, pledges }, now),
    next: next?.nextDueAt
      ? {
          id: next.id,
          purpose: next.purpose,
          account: next.account.name,
          amount: next.amount,
          dueAt: next.nextDueAt,
        }
      : null,
  };
}

/**
 * The Payments page: totals, then pledges or payments (one tab at a time), searched by purpose
 * or by who it is from, a page at a time. With `account` set, it is that account's statement.
 */
export async function getPaymentsView(
  user: SessionUser,
  params: PaymentsParams,
  now: Date = new Date(),
): Promise<PaymentsView> {
  assertCan(user, "records.view");
  const db = tenantDb(user.organisationId);
  const visible = accountReadFilter(user);
  const { currency } = await getOrganisationLocale(user.organisationId);

  let statement: PaymentsView["statement"] = null;
  if (params.account) {
    const account = await db.account.findFirst({
      where: { id: params.account, ...visible },
      select: { id: true, name: true },
    });
    if (!account) throw new AppError("NOT_FOUND", "That record isn't available.");
    const all = await db.customerPayment.findMany({
      where: { accountId: account.id },
      select: {
        id: true,
        purpose: true,
        method: true,
        status: true,
        amount: true,
        receiptNumber: true,
        paidAt: true,
        createdAt: true,
      },
    });
    const s = statementOf(all);
    statement = { account, paid: s.paid, pending: s.pending };
  }

  const account: Prisma.AccountWhereInput = {
    ...visible,
    ...(params.account ? { id: params.account } : {}),
  };
  const search = params.q
    ? {
        OR: [
          { purpose: { contains: params.q, mode: "insensitive" as const } },
          { account: { name: { contains: params.q, mode: "insensitive" as const } } },
        ],
      }
    : {};
  const skip = (params.page - 1) * PAGE_SIZE;
  const { totals, next } = await getPaymentTotals(user, now, params.account);
  const base = {
    currency,
    mobileMoney: currency === DEFAULT_CURRENCY,
    totals,
    next,
    tab: params.tab,
    q: params.q,
    statement,
    canAdd: can(user, "records.edit"),
  };

  if (params.tab === "payments") {
    const where: Prisma.CustomerPaymentWhereInput = { account, ...search };
    const [rows, total] = await Promise.all([
      db.customerPayment.findMany({
        where,
        select: PAYMENT,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip,
        take: PAGE_SIZE,
      }),
      db.customerPayment.count({ where }),
    ]);
    return {
      ...base,
      page: params.page,
      pages: Math.max(1, Math.ceil(total / PAGE_SIZE)),
      total,
      pledges: [],
      payments: rows.map(toPayment),
    };
  }

  const where: Prisma.PledgeWhereInput = { account, ...search };
  const [rows, total] = await Promise.all([
    db.pledge.findMany({
      where,
      select: PLEDGE,
      // What needs collecting first: active with the earliest due date, then the rest.
      orderBy: [{ status: "asc" }, { nextDueAt: { sort: "asc", nulls: "last" } }, { id: "asc" }],
      skip,
      take: PAGE_SIZE,
    }),
    db.pledge.count({ where }),
  ]);
  const paid = await paidByPledge(
    user,
    rows.map((r) => r.id),
  );
  return {
    ...base,
    page: params.page,
    pages: Math.max(1, Math.ceil(total / PAGE_SIZE)),
    total,
    pledges: rows.map((r) => toPledge(user, r, paid.get(r.id), now)),
    payments: [],
  };
}

/** One pledge with its payments, newest first; null when the user cannot see its account. */
export async function getPledge(
  user: SessionUser,
  id: string,
  now: Date = new Date(),
): Promise<PledgeDetail | null> {
  assertCan(user, "records.view");
  const db = tenantDb(user.organisationId);
  const pledge = await db.pledge.findFirst({
    where: { id: String(id), account: accountReadFilter(user) },
    select: PLEDGE,
  });
  if (!pledge) return null;
  const history = await db.customerPayment.findMany({
    where: { pledgeId: pledge.id },
    select: PAYMENT,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 50,
  });
  const paid = history.filter((h) => h.status === "PAID");
  return {
    ...toPledge(
      user,
      pledge,
      { amount: paid.reduce((s, p) => s + p.amount, 0), count: paid.length },
      now,
    ),
    history: history.map(toPayment),
  };
}

/** Every payment the filters match, for the CSV export (capped). */
export async function listPaymentsForExport(
  user: SessionUser,
  params: Pick<PaymentsParams, "q" | "account">,
): Promise<PaymentRow[]> {
  assertCan(user, "records.view");
  const rows = await tenantDb(user.organisationId).customerPayment.findMany({
    where: {
      account: { ...accountReadFilter(user), ...(params.account ? { id: params.account } : {}) },
      ...(params.q
        ? {
            OR: [
              { purpose: { contains: params.q, mode: "insensitive" } },
              { account: { name: { contains: params.q, mode: "insensitive" } } },
            ],
          }
        : {}),
    },
    select: PAYMENT,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 5000,
  });
  return rows.map(toPayment);
}

/** The filter the payments list and its exports share. */
function exportWhere(
  user: SessionUser,
  params: Pick<PaymentsParams, "q" | "account">,
): Prisma.CustomerPaymentWhereInput {
  return {
    account: { ...accountReadFilter(user), ...(params.account ? { id: params.account } : {}) },
    ...(params.q
      ? {
          OR: [
            { purpose: { contains: params.q, mode: "insensitive" } },
            { account: { name: { contains: params.q, mode: "insensitive" } } },
          ],
        }
      : {}),
  };
}

/**
 * E21-21: the same payments for the QuickBooks and Sage files: only money that was really
 * received (PAID), oldest first, each with the invoice it paid.
 */
export async function listPaymentsForAccounting(
  user: SessionUser,
  params: Pick<PaymentsParams, "q" | "account">,
): Promise<ExportPayment[]> {
  assertCan(user, "records.view");
  const rows = await tenantDb(user.organisationId).customerPayment.findMany({
    where: { AND: [exportWhere(user, params), { status: PaymentStatus.PAID }] },
    select: {
      amount: true,
      currency: true,
      method: true,
      reference: true,
      receiptNumber: true,
      purpose: true,
      paidAt: true,
      createdAt: true,
      account: { select: { name: true } },
      invoice: { select: { number: true } },
    },
    orderBy: [{ paidAt: "asc" }, { id: "asc" }],
    take: 5000,
  });
  return rows.map((r) => ({
    date: r.paidAt ?? r.createdAt,
    customer: r.account.name,
    amount: r.amount,
    currency: r.currency,
    method: methodLabel(r.method),
    reference: r.reference,
    receiptNumber: r.receiptNumber,
    invoiceNumber: r.invoice?.number ?? null,
    purpose: r.purpose,
  }));
}
