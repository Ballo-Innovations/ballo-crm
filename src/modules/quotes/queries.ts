// quotes module - reads (E15-04). Every read goes through tenantDb for one organisation.

import "server-only";

import type { Prisma, Role } from "@prisma/client";

import type { SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { assertCan, canEditRecord, opportunityReadFilter } from "@/lib/rbac";
import { tenantDb, type TenantClient } from "@/lib/tenant-db";
import { CONTRACT_ROLES } from "@/modules/contracts/types";
import { loadPricedProducts } from "@/modules/pricing/queries";
import type { AppliedRule } from "@/modules/pricing/service";

import {
  APPROVER_ROLES,
  DEFAULT_DISCOUNT_LIMITS,
  effectiveStatus,
  limitFor,
  manualDiscountBps,
  quoteLabel,
} from "./service";
import type {
  ApprovalView,
  DiscountLimitRow,
  QuoteLineView,
  QuotePanelData,
  QuoteView,
} from "./types";

export const QUOTE_INCLUDE = {
  lines: { orderBy: { position: "asc" } },
  approvals: { orderBy: { createdAt: "desc" }, take: 1 },
} satisfies Prisma.QuoteInclude;

type QuoteRow = Prisma.QuoteGetPayload<{ include: typeof QUOTE_INCLUDE }>;

function appliedOf(json: Prisma.JsonValue): AppliedRule[] {
  return Array.isArray(json) ? (json as unknown as AppliedRule[]) : [];
}

export function lineView(l: QuoteRow["lines"][number]): QuoteLineView {
  return {
    id: l.id,
    productCode: l.productCode,
    description: l.description,
    quantity: l.quantity,
    termMonths: l.termMonths,
    unitPrice: l.unitPrice,
    listTotal: l.listTotal,
    ruleDiscount: l.ruleDiscount,
    manualDiscount: l.manualDiscount,
    setupFee: l.setupFee,
    total: l.total,
    applied: appliedOf(l.appliedRules),
  };
}

function approvalView(
  a: QuoteRow["approvals"][number] | undefined,
  names: Map<string, string>,
): ApprovalView | null {
  if (!a) return null;
  return {
    id: a.id,
    status: a.status,
    reason: a.reason,
    discountBps: a.discountBps,
    requestedById: a.requestedById,
    requestedBy: names.get(a.requestedById) ?? "A former member",
    decidedBy: a.decidedById ? (names.get(a.decidedById) ?? "A former member") : null,
    comment: a.comment,
    createdAt: a.createdAt.toISOString(),
    decidedAt: a.decidedAt?.toISOString() ?? null,
  };
}

export function quoteView(
  q: QuoteRow,
  now: Date,
  latestVersion: number,
  names: Map<string, string> = new Map(),
): QuoteView {
  return {
    id: q.id,
    label: quoteLabel(q.number, q.version),
    number: q.number,
    version: q.version,
    status: effectiveStatus(q, now),
    validUntil: q.validUntil.toISOString(),
    notes: q.notes ?? "",
    listTotal: q.listTotal,
    discountTotal: q.discountTotal,
    setupTotal: q.setupTotal,
    total: q.total,
    sentAt: q.sentAt?.toISOString() ?? null,
    viewedAt: q.viewedAt?.toISOString() ?? null,
    decidedAt: q.decidedAt?.toISOString() ?? null,
    decidedByName: q.decidedByName,
    declineReason: q.declineReason,
    accountingRef: q.accountingRef,
    createdAt: q.createdAt.toISOString(),
    lines: q.lines.map(lineView),
    superseded: q.version < latestVersion,
    discountBps: manualDiscountBps(q.lines),
    approval: approvalView(q.approvals[0], names),
  };
}

/** The deal this user may see, with what the quote panel needs from it. */
export async function visibleDeal(db: TenantClient, user: SessionUser, opportunityId: string) {
  const deal = await db.opportunity.findFirst({
    where: { AND: [{ id: String(opportunityId) }, opportunityReadFilter(user)] },
    select: {
      id: true,
      name: true,
      ownerId: true,
      accountId: true,
      account: { select: { name: true } },
    },
  });
  if (!deal) throw new AppError("NOT_FOUND", "That deal isn't available.");
  return deal;
}

/** The deal drawer's Quotes section: the deal's quotes newest first, the catalogue, the contacts. */
export async function getQuotePanel(
  user: SessionUser,
  opportunityId: string,
  now = new Date(),
): Promise<QuotePanelData> {
  assertCan(user, "records.view");
  const db = tenantDb(user.organisationId);
  const deal = await visibleDeal(db, user, opportunityId);
  const [quotes, products, contacts, org] = await Promise.all([
    db.quote.findMany({
      where: { opportunityId: deal.id },
      include: QUOTE_INCLUDE,
      orderBy: [{ number: "desc" }, { version: "desc" }],
    }),
    loadPricedProducts(db),
    db.contact.findMany({
      where: { accountId: deal.accountId },
      select: { id: true, firstName: true, lastName: true, email: true, phone: true },
      orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
    }),
    db.organisation.findUnique({
      where: { id: user.organisationId },
      select: { name: true },
    }),
  ]);
  const latest = new Map<number, number>();
  for (const q of quotes) latest.set(q.number, Math.max(latest.get(q.number) ?? 0, q.version));
  const people = new Set(
    quotes.flatMap((q) => q.approvals.flatMap((a) => [a.requestedById, a.decidedById ?? ""])),
  );
  people.delete("");
  const [names, limits] = await Promise.all([
    people.size
      ? db.user
          .findMany({ where: { id: { in: [...people] } }, select: { id: true, name: true } })
          .then((us) => new Map(us.map((u) => [u.id, u.name ?? "A member"])))
      : new Map<string, string>(),
    loadDiscountLimits(db),
  ]);
  return {
    quotes: quotes.map((q) => quoteView(q, now, latest.get(q.number) ?? q.version, names)),
    products,
    contacts: contacts.map((c) => ({
      id: c.id,
      name: `${c.firstName} ${c.lastName}`.trim(),
      firstName: c.firstName,
      email: c.email,
      phone: c.phone,
    })),
    canEdit: canEditRecord(user, deal),
    // Whoever may make contracts (E7-07) turns an accepted quote into one.
    canContract: CONTRACT_ROLES.includes(user.role),
    accountId: deal.accountId,
    accountName: deal.account.name,
    sellerName: org?.name ?? "",
    me: {
      id: user.id,
      limitBps: limitFor(user.role, limits),
      canApprove: APPROVER_ROLES.includes(user.role),
    },
  };
}

/** The organisation's own limits per role (E15-05); roles it has not set use the defaults. */
export async function loadDiscountLimits(db: TenantClient): Promise<Partial<Record<Role, number>>> {
  const rows = await db.discountLimit.findMany({ select: { role: true, maxBps: true } });
  return Object.fromEntries(rows.map((r) => [r.role, r.maxBps]));
}

const ROLE_LABEL: Record<Role, string> = {
  ADMIN: "Admin",
  MANAGER: "Manager",
  REP: "Sales rep",
  MARKETING: "Marketing",
  LEGAL: "Legal",
  READONLY: "Read only",
};

/** Settings > Products: each role's limit, and whether it is the default. ADMIN only. */
export async function getDiscountLimits(user: SessionUser): Promise<DiscountLimitRow[]> {
  assertCan(user, "admin.manage");
  const limits = await loadDiscountLimits(tenantDb(user.organisationId));
  return (Object.keys(DEFAULT_DISCOUNT_LIMITS) as Role[]).map((role) => ({
    role,
    label: ROLE_LABEL[role],
    maxBps: limitFor(role, limits),
    isDefault: limits[role] === undefined,
  }));
}

/** One quote with its deal, for the PDF; null when the user cannot see the deal. */
export async function getQuoteForPdf(user: SessionUser, id: string) {
  assertCan(user, "records.view");
  const db = tenantDb(user.organisationId);
  const quote = await db.quote.findFirst({
    where: { id: String(id), opportunity: opportunityReadFilter(user) },
    include: {
      ...QUOTE_INCLUDE,
      opportunity: { select: { account: { select: { name: true } } } },
      organisation: { select: { name: true } },
    },
  });
  return quote;
}
