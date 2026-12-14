// accounts module - Account 360, contacts, subscriptions.
// Owner: Dev A | Epic: E2 (docs/04-delivery/03-tickets.csv)
//
// Read queries (Prisma). Apply row-level filters here: reps see own + team records.

import "server-only";

import type { EngagementType, Prisma } from "@prisma/client";

import { tenantDb } from "@/lib/tenant-db";
import { customFilterIds, customTextIds, loadDefs } from "@/modules/customfields/queries";
import {
  accountReadFilter,
  can,
  canEditRecord,
  reportingLine,
  scopeFor,
  type RbacUser,
} from "@/lib/rbac";

import {
  eventPoints,
  paginate,
  sortRows,
  summariseAccounts,
  toAccountOverview,
  toAccountRow,
  toServices,
} from "./service";
import type {
  AccountEditFields,
  AccountListParams,
  AccountListResult,
  AccountOverview,
  AccountRow,
  ContactRow,
  ServicesView,
  TimelineView,
} from "./types";

/**
 * Every word must appear in the name, the city, a contact's first or last name or (E18-03) a
 * text custom field; `customIds[i]` are the accounts whose custom text holds word i.
 */
function searchFilter(q: string, customIds: string[][] = []): Prisma.AccountWhereInput[] {
  return q
    .split(/\s+/)
    .filter(Boolean)
    .map((word, i) => {
      const contains = { contains: word, mode: "insensitive" as const };
      return {
        OR: [
          { name: contains },
          { city: contains },
          { contacts: { some: { OR: [{ firstName: contains }, { lastName: contains }] } } },
          ...(customIds[i]?.length ? [{ id: { in: customIds[i] } }] : []),
        ],
      };
    });
}

/**
 * The accounts list (E2-01), scoped to what the user may see (TC-03). ARR and pipeline are
 * aggregates across relations, so rows are sorted and paged in memory: fine at the PRD's
 * scale (about 200 accounts); move to SQL if that grows by an order of magnitude.
 */
export async function listAccounts(
  user: RbacUser,
  params: AccountListParams,
): Promise<AccountListResult> {
  const db = tenantDb(user.organisationId);
  const scope = accountReadFilter(user);
  // E18-03: custom field filters and text, read from the JSON column by id.
  const defs = await loadDefs(db, "ACCOUNT", { activeOnly: true });
  const [cfIds, textIds] = await Promise.all([
    params.cf ? customFilterIds(user.organisationId, "ACCOUNT", defs, params.cf) : null,
    Promise.all(
      params.q
        .split(/\s+/)
        .filter(Boolean)
        .map((w) => customTextIds(user.organisationId, "ACCOUNT", defs, w)),
    ),
  ]);
  const where: Prisma.AccountWhereInput = {
    AND: [
      scope,
      ...(cfIds ? [{ id: { in: cfIds } }] : []),
      ...(params.ids?.length ? [{ id: { in: params.ids } }] : []),
      ...(params.kind ? [{ kind: params.kind }] : []),
      ...(params.sector.length ? [{ sector: { in: params.sector } }] : []),
      ...(params.tier.length ? [{ tier: { in: params.tier } }] : []),
      ...searchFilter(params.q, textIds),
    ],
  };

  const [accounts, grandTotal] = await Promise.all([
    db.account.findMany({
      where,
      select: {
        id: true,
        kind: true,
        name: true,
        city: true,
        sector: true,
        sectorOption: { select: { name: true } },
        tier: true,
        lifecycle: true,
        engagementScore: true,
        customFields: true,
        owner: { select: { name: true } },
        subscriptions: { select: { annualValue: true, active: true } },
        opportunities: { select: { amount: true, stage: true } },
      },
    }),
    db.account.count({ where: scope }),
  ]);

  // The lifecycle tab filters after the summary, so every tab shows its own count (A2 design).
  const all = accounts.map(toAccountRow);
  const summary = summariseAccounts(all);
  const shown = params.lifecycle.length
    ? all.filter((r) => params.lifecycle.includes(r.lifecycle))
    : all;
  const sorted = sortRows(shown, params.sort, params.dir);
  const page = paginate(sorted, params.page, params.pageSize);
  if (params.view === "cards") page.rows = await withNextBest(db, page.rows);
  return { ...page, grandTotal, summary };
}

/**
 * Cards view: each account's top open recommendation (highest probability, not dismissed),
 * as the product's name. One query for the page, not one per card.
 */
async function withNextBest(
  db: ReturnType<typeof tenantDb>,
  rows: AccountRow[],
): Promise<AccountRow[]> {
  if (!rows.length) return rows;
  const recs = await db.recommendation.findMany({
    where: { accountId: { in: rows.map((r) => r.id) }, dismissed: false },
    orderBy: { probability: "desc" },
    select: { accountId: true, productCode: true },
  });
  const products = await db.product.findMany({
    where: { code: { in: [...new Set(recs.map((r) => r.productCode))] } },
    select: { code: true, name: true },
  });
  const name = new Map(products.map((p) => [p.code, p.name]));
  const top = new Map<string, string>();
  for (const r of recs) {
    if (!top.has(r.accountId)) top.set(r.accountId, name.get(r.productCode) ?? r.productCode);
  }
  return rows.map((r) => ({ ...r, nextBest: top.get(r.id) ?? null }));
}

/**
 * Account 360 header and Overview (E2-02). Null when the account does not exist or the user
 * may not see it (TC-03), so the page shows the same "not available" either way.
 */
export async function getAccountOverview(
  user: RbacUser,
  id: string,
): Promise<AccountOverview | null> {
  const db = tenantDb(user.organisationId);
  const account = await db.account.findFirst({
    where: { AND: [accountReadFilter(user), { id }] },
    select: {
      id: true,
      kind: true,
      name: true,
      city: true,
      sector: true,
      sectorOption: { select: { name: true } },
      tier: true,
      lifecycle: true,
      engagementScore: true,
      healthScore: true,
      customFields: true,
      owner: { select: { name: true } },
      subscriptions: { select: { annualValue: true, active: true } },
      opportunities: { select: { amount: true, weightedValue: true, stage: true } },
    },
  });
  return account ? toAccountOverview(account) : null;
}

const CONTACT_FIELDS = {
  id: true,
  firstName: true,
  lastName: true,
  title: true,
  email: true,
  phone: true,
  influence: true,
  stance: true,
  customFields: true,
} as const;

/** The Contacts tab (E2-03): most influential first. Null when the account is not visible. */
export async function listContacts(
  user: RbacUser,
  accountId: string,
): Promise<ContactRow[] | null> {
  const db = tenantDb(user.organisationId);
  const account = await db.account.findFirst({
    where: { AND: [accountReadFilter(user), { id: accountId }] },
    select: {
      contacts: {
        select: CONTACT_FIELDS,
        orderBy: [{ influence: "desc" }, { lastName: "asc" }, { firstName: "asc" }],
      },
    },
  });
  return account ? account.contacts : null;
}

/** Whether the user may change this account's records (REP: own accounts only). */
export async function canEditAccount(user: RbacUser, accountId: string): Promise<boolean> {
  const db = tenantDb(user.organisationId);
  if (!can(user, "records.edit")) return false;
  const account = await db.account.findFirst({
    where: { AND: [accountReadFilter(user), { id: accountId }] },
    select: { ownerId: true },
  });
  return !!account && canEditRecord(user, account);
}

/** The Services tab (E2-04). Null when the account is not visible. */
export async function listServices(
  user: RbacUser,
  accountId: string,
): Promise<ServicesView | null> {
  const db = tenantDb(user.organisationId);
  const [account, catalogue] = await Promise.all([
    db.account.findFirst({
      where: { AND: [accountReadFilter(user), { id: accountId }] },
      select: {
        subscriptions: {
          select: {
            id: true,
            productCode: true,
            annualValue: true,
            usagePct: true,
            active: true,
            startDate: true,
            endDate: true,
          },
        },
      },
    }),
    db.product.findMany({ select: { code: true, name: true, category: true, listPrice: true } }),
  ]);
  return account ? toServices(account.subscriptions, catalogue) : null;
}

/**
 * The Timeline tab (E2-05): the account's engagement events, newest first, optionally of some
 * types, `limit` at a time. Null when the account is not visible.
 */
export async function listTimeline(
  user: RbacUser,
  accountId: string,
  opts: { types: EngagementType[]; limit: number },
): Promise<TimelineView | null> {
  const db = tenantDb(user.organisationId);
  const visible = await db.account.findFirst({
    where: { AND: [accountReadFilter(user), { id: accountId }] },
    select: { id: true },
  });
  if (!visible) return null;

  const where = { accountId, ...(opts.types.length ? { type: { in: opts.types } } : {}) };
  const [rows, byType] = await Promise.all([
    db.engagementEvent.findMany({
      where,
      orderBy: [{ occurredAt: "desc" }, { id: "desc" }],
      take: opts.limit + 1,
      select: {
        id: true,
        type: true,
        title: true,
        body: true,
        occurredAt: true,
        createdById: true,
        meta: true,
        contact: { select: { firstName: true, lastName: true } },
      },
    }),
    db.engagementEvent.groupBy({ by: ["type"], where: { accountId }, _count: { _all: true } }),
  ]);
  const authorIds = [...new Set(rows.map((r) => r.createdById).filter((id): id is string => !!id))];
  const authors = new Map(
    (
      await db.user.findMany({ where: { id: { in: authorIds } }, select: { id: true, name: true } })
    ).map((u) => [u.id, u.name]),
  );
  return {
    events: rows.slice(0, opts.limit).map((r) => ({
      id: r.id,
      type: r.type,
      title: r.title,
      body: r.body,
      occurredAt: r.occurredAt,
      points: eventPoints(r.type),
      createdBy: r.createdById ? (authors.get(r.createdById) ?? null) : null,
      contact: r.contact ? `${r.contact.firstName} ${r.contact.lastName}` : null,
      deliveryStatus: deliveryStatusOf(r.type, r.meta),
    })),
    hasMore: rows.length > opts.limit,
    counts: Object.fromEntries(byType.map((g) => [g.type, g._count._all])),
  };
}

/** An outbound message's delivery status (E9-06, E9-10: QUEUED until the receipt says SENT). */
function deliveryStatusOf(type: EngagementType, meta: unknown): string | null {
  if (type !== "SMS" && type !== "EMAIL_OUT" && type !== "WHATSAPP") return null;
  if (typeof meta !== "object" || meta === null || !("status" in meta)) return null;
  return typeof meta.status === "string" ? meta.status : null;
}

/** The Edit account form's starting values; null when the user cannot see the account. */
export async function getAccountEditFields(
  user: RbacUser,
  id: string,
): Promise<AccountEditFields | null> {
  const db = tenantDb(user.organisationId);
  return db.account.findFirst({
    where: { AND: [accountReadFilter(user), { id }] },
    select: {
      id: true,
      name: true,
      sector: true,
      tier: true,
      lifecycle: true,
      city: true,
      website: true,
      employees: true,
      sites: true,
      ownerId: true,
      customFields: true,
    },
  });
}

/**
 * Who a manager or admin may hand an account to: active reps, managers and admins. Empty for
 * anyone who cannot reassign, so the form shows no Owner field to them.
 */
export async function listAccountOwnerOptions(
  user: RbacUser,
): Promise<{ id: string; name: string }[]> {
  const db = tenantDb(user.organisationId);
  if (scopeFor(user.role, "records.edit") !== "all") return [];
  // A manager bounded by their reporting line hands records only to people in it (E18-02).
  const line = reportingLine(user);
  return db.user.findMany({
    where: {
      ...(line ? { id: { in: [...line] } } : {}),
      memberships: {
        some: {
          organisationId: user.organisationId,
          active: true,
          role: { in: ["REP", "MANAGER", "ADMIN"] },
        },
      },
    },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });
}
