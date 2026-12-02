// cims module - RBAC admin, audit log, API keys, data protection.
// Owner: Dev A | Epic: E8 (docs/04-delivery/03-tickets.csv)
//
// Read queries (Prisma). Everything here is for admins only.

import "server-only";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { accountReadFilter, assertCan, can } from "@/lib/rbac";

import type { Prisma } from "@prisma/client";

import { lusakaDayStart } from "./service";
import {
  type ApiKeyRow,
  AUDIT_PAGE_SIZE,
  type AuditJson,
  type AuditParams,
  type AuditResult,
  type UserRow,
  type ProductRow,
} from "./types";

export const USER_FIELDS = {
  id: true,
  name: true,
  email: true,
  role: true,
  teamId: true,
  active: true,
  createdAt: true,
} as const;

/** Every user, active first, then by name. ADMIN only (TC-02). */
export async function listUsers(user: SessionUser): Promise<UserRow[]> {
  assertCan(user, "admin.manage");
  return db.user.findMany({
    select: USER_FIELDS,
    orderBy: [{ active: "desc" }, { name: "asc" }],
  });
}

// ---------- Audit log (E8-02) ----------

const asJson = (v: Prisma.JsonValue | null): AuditJson =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

/** The audit log, newest first, 25 a page; entity, actor and date filters combine. ADMIN only. */
export async function listAudit(user: SessionUser, p: AuditParams): Promise<AuditResult> {
  assertCan(user, "admin.manage");
  const at: Prisma.DateTimeFilter = {};
  if (p.from) at.gte = lusakaDayStart(p.from);
  if (p.to) at.lt = new Date(lusakaDayStart(p.to).getTime() + 86_400_000);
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
  assertCan(user, "admin.manage");
  const keys = await db.apiKey.findMany({
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      name: true,
      userId: true,
      lastUsed: true,
      createdAt: true,
      user: { select: { name: true, role: true } },
    },
  });
  return keys.map(({ user: owner, ...k }) => ({ ...k, owner: owner.name, ownerRole: owner.role }));
}

// ---------- Data protection (E8-05) ----------

/** An account's marketing consent for its Overview, if the user can see it; admins may change it. */
export async function getMarketingConsent(
  user: SessionUser,
  accountId: string,
): Promise<{ value: boolean; canEdit: boolean } | null> {
  const a = await db.account.findFirst({
    where: { AND: [accountReadFilter(user), { id: accountId }] },
    select: { consentMarketing: true },
  });
  return a ? { value: a.consentMarketing, canEdit: can(user, "admin.manage") } : null;
}

/** Accounts to pick from on the Data protection tab. ADMIN only. */
export async function listAccountsForPrivacy(user: SessionUser) {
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
  assertCan(user, "admin.manage");
  return db.product.findMany({
    select: { code: true, name: true, category: true, listPrice: true },
    orderBy: [{ category: "asc" }, { name: "asc" }],
  });
}
