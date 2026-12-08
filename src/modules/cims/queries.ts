// cims module - RBAC admin, audit log, API keys, data protection.
// Owner: Dev A | Epic: E8 (docs/04-delivery/03-tickets.csv)
//
// Read queries (Prisma). Everything here is for admins only.

import "server-only";

import type { SessionUser } from "@/lib/auth";
import { db as platformDb } from "@/lib/db";
import { dayStartIn } from "@/lib/dates";
import { getOrganisationLocale } from "@/lib/organisation";
import { tenantDb } from "@/lib/tenant-db";
import { accountReadFilter, assertCan, can } from "@/lib/rbac";

import type { Prisma } from "@prisma/client";

import {
  type ApiKeyRow,
  AUDIT_PAGE_SIZE,
  type AuditJson,
  type AuditParams,
  type AuditResult,
  type UserRow,
  type ProductRow,
} from "./types";

/**
 * A member of an organisation as the Users tab shows them. The person (name, email) is the
 * platform-wide user; role, team and the active flag are theirs in this organisation only.
 */
export const MEMBER_FIELDS = {
  role: true,
  teamId: true,
  team: { select: { name: true } },
  active: true,
  createdAt: true,
  user: { select: { id: true, name: true, email: true } },
} as const;

type MemberRecord = {
  role: UserRow["role"];
  teamId: string | null;
  team: { name: string } | null;
  active: boolean;
  createdAt: Date;
  user: { id: string; name: string; email: string };
};

export function toUserRow({ user, team, ...membership }: MemberRecord): UserRow {
  return { ...user, ...membership, team: team?.name ?? null };
}

/** Everyone in the admin's organisation, active first, then by name. ADMIN only (TC-02). */
export async function listUsers(user: SessionUser): Promise<UserRow[]> {
  assertCan(user, "admin.manage");
  const members = await platformDb.membership.findMany({
    where: { organisationId: user.organisationId },
    select: MEMBER_FIELDS,
    orderBy: [{ active: "desc" }, { user: { name: "asc" } }],
  });
  return members.map(toUserRow);
}

// ---------- Audit log (E8-02) ----------

const asJson = (v: Prisma.JsonValue | null): AuditJson =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

/** The calendar day after "2026-11-30": "2026-12-01". */
const nextDay = (day: string) =>
  new Date(Date.parse(`${day}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

/** The audit log, newest first, 25 a page; entity, actor and date filters combine. ADMIN only. */
export async function listAudit(user: SessionUser, p: AuditParams): Promise<AuditResult> {
  const db = tenantDb(user.organisationId);
  assertCan(user, "admin.manage");
  const at: Prisma.DateTimeFilter = {};
  // Calendar days in the organisation's time zone (E12-16).
  const { timeZone } = await getOrganisationLocale(user.organisationId);
  if (p.from) at.gte = dayStartIn(p.from, timeZone);
  if (p.to) at.lt = dayStartIn(nextDay(p.to), timeZone);
  const where: Prisma.AuditLogWhereInput = {
    ...(p.q ? { entityId: { contains: p.q } } : {}),
    ...(p.entity.length ? { entity: { in: p.entity } } : {}),
    ...(p.actor.length ? { actorId: { in: p.actor } } : {}),
    ...(p.from || p.to ? { at } : {}),
  };
  const [total, rows, entities, actorIds] = await Promise.all([
    db.auditLog.count({ where }),
    db.auditLog.findMany({
      where,
      orderBy: [{ at: "desc" }, { id: "desc" }],
      skip: (p.page - 1) * AUDIT_PAGE_SIZE,
      take: AUDIT_PAGE_SIZE,
      include: { actor: { select: { name: true } } },
    }),
    db.auditLog.findMany({
      distinct: ["entity"],
      select: { entity: true },
      orderBy: { entity: "asc" },
    }),
    db.auditLog.findMany({
      distinct: ["actorId"],
      select: { actorId: true },
      where: { actorId: { not: null } },
    }),
  ]);
  const actors = await db.user.findMany({
    where: { id: { in: actorIds.map((a) => a.actorId!).filter(Boolean) } },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });
  return {
    rows: rows.map((r) => ({
      id: r.id,
      at: r.at,
      actorId: r.actorId,
      actor: r.actor?.name ?? null,
      entity: r.entity,
      entityId: r.entityId,
      action: r.action,
      before: asJson(r.before),
      after: asJson(r.after),
    })),
    total,
    page: p.page,
    pageCount: Math.max(1, Math.ceil(total / AUDIT_PAGE_SIZE)),
    entities: entities.map((e) => e.entity),
    actors,
  };
}

// ---------- API keys (E8-03) ----------

/** Every key: name, owner, when made and last used. Never the hash. ADMIN only. */
export async function listApiKeys(user: SessionUser): Promise<ApiKeyRow[]> {
  const db = tenantDb(user.organisationId);
  assertCan(user, "admin.manage");
  const keys = await db.apiKey.findMany({
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      name: true,
      userId: true,
      lastUsed: true,
      createdAt: true,
      user: {
        select: {
          name: true,
          memberships: { where: { organisationId: user.organisationId }, select: { role: true } },
        },
      },
    },
  });
  return keys.map(({ user: owner, ...k }) => ({
    ...k,
    owner: owner.name,
    // The owner's role in this organisation; a key outlives nobody's membership (it stops working).
    ownerRole: owner.memberships[0]?.role ?? "READONLY",
  }));
}

// ---------- Data protection (E8-05) ----------

/** An account's marketing consent for its Overview, if the user can see it; admins may change it. */
export async function getMarketingConsent(
  user: SessionUser,
  accountId: string,
): Promise<{ value: boolean; canEdit: boolean } | null> {
  const db = tenantDb(user.organisationId);
  const a = await db.account.findFirst({
    where: { AND: [accountReadFilter(user), { id: accountId }] },
    select: { consentMarketing: true },
  });
  return a ? { value: a.consentMarketing, canEdit: can(user, "admin.manage") } : null;
}

/** Accounts to pick from on the Data protection tab. ADMIN only. */
export async function listAccountsForPrivacy(user: SessionUser) {
  const db = tenantDb(user.organisationId);
  assertCan(user, "admin.manage");
  return db.account.findMany({
    select: {
      id: true,
      name: true,
      consentMarketing: true,
      _count: { select: { contacts: true } },
    },
    orderBy: { name: "asc" },
  });
}

/** The product catalogue (Settings, admins only), by category then name. */
export async function listProducts(user: SessionUser): Promise<ProductRow[]> {
  const db = tenantDb(user.organisationId);
  assertCan(user, "admin.manage");
  return db.product.findMany({
    select: { code: true, name: true, category: true, listPrice: true },
    orderBy: [{ category: "asc" }, { name: "asc" }],
  });
}
