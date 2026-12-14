// recordtypes module - reads (E22, ADR-008). Every read is for the signed-in user's
// organisation. A record linked to an account (directly, or through its person or deal) is seen
// by whoever may see that account; a record linked to nothing is seen by everyone who may see
// records at all.

import "server-only";

import { cache } from "react";
import { Prisma } from "@prisma/client";

import type { SessionUser } from "@/lib/auth";
import { organisationPlan } from "@/lib/organisation";
import { recordTypeLimit } from "@/lib/plans";
import {
  accountReadFilter,
  assertCan,
  can,
  canEditRecord,
  opportunityReadFilter,
  scopeFor,
} from "@/lib/rbac";
import { tenantDb, type TenantClient } from "@/lib/tenant-db";
import { asValues } from "@/modules/customfields/service";

import { BLANK, HAS_VALUE } from "@/modules/customfields/types";

import { filterableFields, parseFields, parseLinks, type RecordFilter } from "./service";
import {
  PAGE_SIZE,
  type LinkKey,
  type LinkOption,
  type LinkRef,
  type LinkedView,
  type RecordListView,
  type RecordRow,
  type RecordTypeDef,
  type RecordTypeNav,
  type RecordTypeSettings,
} from "./types";

const TYPE = {
  id: true,
  key: true,
  nameOne: true,
  nameMany: true,
  links: true,
  fields: true,
  order: true,
  archived: true,
} as const;

type TypeRow = Prisma.RecordTypeGetPayload<{ select: typeof TYPE }>;

export function toTypeDef(row: TypeRow): RecordTypeDef {
  return { ...row, links: parseLinks(row.links), fields: parseFields(row.fields) };
}

/** The organisation's record types in menu order; archived ones only on request. */
export async function loadRecordTypes(
  db: TenantClient,
  opts: { withArchived?: boolean } = {},
): Promise<RecordTypeDef[]> {
  const rows = await db.recordType.findMany({
    where: opts.withArchived ? {} : { archived: false },
    orderBy: [{ order: "asc" }, { nameMany: "asc" }],
    select: TYPE,
  });
  return rows.map(toTypeDef);
}

/** The active types for the menu. Once per request: the layout and the pages both ask. */
export const getRecordTypesNav = cache(async (organisationId: string): Promise<RecordTypeNav[]> => {
  const types = await loadRecordTypes(tenantDb(organisationId));
  return types.map(({ key, nameOne, nameMany }) => ({ key, nameOne, nameMany }));
});

/** One active type by its address, or null. */
export async function getRecordType(user: SessionUser, key: string): Promise<RecordTypeDef | null> {
  assertCan(user, "records.view");
  const row = await tenantDb(user.organisationId).recordType.findFirst({
    where: { key, archived: false },
    select: TYPE,
  });
  return row ? toTypeDef(row) : null;
}

/** Settings, Record types: every type, archived ones last, with its record count. Admins. */
export async function getRecordTypeSettings(user: SessionUser): Promise<RecordTypeSettings> {
  assertCan(user, "admin.manage");
  const db = tenantDb(user.organisationId);
  const [types, counts, plan] = await Promise.all([
    loadRecordTypes(db, { withArchived: true }),
    db.customRecord.groupBy({ by: ["typeId"], _count: { _all: true } }),
    organisationPlan(user.organisationId).then((p) => p ?? "STARTER"),
  ]);
  const byType = new Map(counts.map((c) => [c.typeId, c._count._all]));
  return {
    types: types
      .map((t) => ({ ...t, records: byType.get(t.id) ?? 0 }))
      .sort((a, b) => Number(a.archived) - Number(b.archived)),
    limit: recordTypeLimit(plan),
  };
}

const RECORD = {
  id: true,
  name: true,
  values: true,
  updatedAt: true,
  createdById: true,
  account: { select: { id: true, name: true, ownerId: true } },
  contact: { select: { id: true, firstName: true, lastName: true } },
  opportunity: { select: { id: true, name: true } },
} as const;

type StoredRecord = Prisma.CustomRecordGetPayload<{ select: typeof RECORD }>;

/** Which records of the organisation this user may see. */
export function recordReadFilter(user: SessionUser): Prisma.CustomRecordWhereInput {
  const accounts = accountReadFilter(user);
  // Unbounded scope sees every record. An empty relation filter (`account: {}`) does not mean
  // "any account" on an optional relation, so it is left out rather than passed on.
  if (Object.keys(accounts).length === 0) return {};
  return { OR: [{ accountId: null }, { account: { is: accounts } }] };
}

/**
 * Whether the user may change or delete a record: through its account when it has one, as for
 * the account itself; otherwise managers and admins, and the person who added it.
 */
export function mayEditRecord(
  user: SessionUser,
  record: { createdById: string | null; account: { ownerId: string } | null },
): boolean {
  const scope = scopeFor(user.role, "records.edit");
  if (scope === "none") return false;
  if (record.account) return canEditRecord(user, record.account);
  return scope === "all" || record.createdById === user.id;
}

function toRow(user: SessionUser, r: StoredRecord): RecordRow {
  return {
    id: r.id,
    name: r.name,
    account: r.account && { id: r.account.id, name: r.account.name },
    contact: r.contact && {
      id: r.contact.id,
      name: `${r.contact.firstName} ${r.contact.lastName}`.trim(),
    },
    opportunity: r.opportunity,
    values: asValues(r.values),
    updatedAt: r.updatedAt,
    canEdit: mayEditRecord(user, r),
  };
}

/** Ids of the type's records whose text fields contain the word. */
async function textValueIds(
  organisationId: string,
  type: RecordTypeDef,
  word: string,
): Promise<string[]> {
  const keys = type.fields
    .filter((f) => f.type === "TEXT" || f.type === "SELECT")
    .map((f) => f.key);
  if (!keys.length) return [];
  const like = `%${word.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  // Raw SQL is not scoped by the tenant client, so it names the organisation itself (ADR-005).
  const rows = await tenantDb(organisationId).$queryRaw<{ id: string }[]>`
    SELECT r.id FROM "CustomRecord" r
    WHERE r."organisationId" = ${organisationId} AND r."typeId" = ${type.id}
      AND (${Prisma.join(
        keys.map((k) => Prisma.sql`(r."values" ->> ${k}) ILIKE ${like}`),
        " OR ",
      )})
    LIMIT 500`;
  return rows.map((r) => r.id);
}

/**
 * Ids of the type's records that pass the filters (every field, any value within one), or null
 * when none is set.
 */
async function filteredIds(
  organisationId: string,
  type: RecordTypeDef,
  filter: RecordFilter,
): Promise<string[] | null> {
  const conds = filterableFields(type.fields).flatMap((f) => {
    const picked = filter[f.key] ?? [];
    if (!picked.length) return [];
    const v = Prisma.sql`(r."values" -> ${f.key})`;
    const parts = picked.map((p) => {
      if (p === BLANK) return Prisma.sql`${v} IS NULL`;
      if (p === HAS_VALUE) return Prisma.sql`${v} IS NOT NULL`;
      if (f.type === "BOOLEAN") return Prisma.sql`${v} = ${p === "yes" ? "true" : "false"}::jsonb`;
      return Prisma.sql`(r."values" ->> ${f.key}) = ${p}`;
    });
    return [Prisma.sql`(${Prisma.join(parts, " OR ")})`];
  });
  if (!conds.length) return null;
  const rows = await tenantDb(organisationId).$queryRaw<{ id: string }[]>`
    SELECT r.id FROM "CustomRecord" r
    WHERE r."organisationId" = ${organisationId} AND r."typeId" = ${type.id}
      AND ${Prisma.join(conds, " AND ")}`;
  return rows.map((r) => r.id);
}

/**
 * One type's records, newest change first, a page at a time. `q` matches the record's name,
 * its text values, and the name of the account it is linked to. Null when the organisation has
 * no such (active) type.
 */
export async function listRecords(
  user: SessionUser,
  typeKey: string,
  params: { q?: string; page?: number; filter?: RecordFilter } = {},
): Promise<RecordListView | null> {
  assertCan(user, "records.view");
  const db = tenantDb(user.organisationId);
  const found = await db.recordType.findFirst({
    where: { key: typeKey, archived: false },
    select: TYPE,
  });
  if (!found) return null;
  const type = toTypeDef(found);
  const q = (params.q ?? "").trim().slice(0, 80);
  const search: Prisma.CustomRecordWhereInput = q
    ? {
        OR: [
          { name: { contains: q, mode: "insensitive" } },
          { account: { name: { contains: q, mode: "insensitive" } } },
          { id: { in: await textValueIds(user.organisationId, type, q) } },
        ],
      }
    : {};
  const filter = params.filter ?? {};
  const passing = await filteredIds(user.organisationId, type, filter);
  const visible: Prisma.CustomRecordWhereInput = {
    typeId: type.id,
    AND: [recordReadFilter(user)],
  };
  const where: Prisma.CustomRecordWhereInput = {
    AND: [visible, search, passing ? { id: { in: passing } } : {}],
  };
  const [total, grandTotal] = await Promise.all([
    db.customRecord.count({ where }),
    db.customRecord.count({ where: visible }),
  ]);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(Math.max(1, Math.floor(params.page ?? 1) || 1), pages);
  const rows = await db.customRecord.findMany({
    where,
    orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
    skip: (page - 1) * PAGE_SIZE,
    take: PAGE_SIZE,
    select: RECORD,
  });
  return {
    type,
    rows: rows.map((r) => toRow(user, r)),
    total,
    grandTotal,
    page,
    pages,
    q,
    filter,
    canAdd: can(user, "records.edit"),
  };
}

/** One record with its type, or null when it does not exist or the user may not see it. */
export async function getRecord(
  user: SessionUser,
  id: string,
): Promise<{ type: RecordTypeDef; record: RecordRow } | null> {
  assertCan(user, "records.view");
  const r = await tenantDb(user.organisationId).customRecord.findFirst({
    where: { id, AND: [recordReadFilter(user)] },
    select: { ...RECORD, type: { select: TYPE } },
  });
  if (!r) return null;
  return { type: toTypeDef(r.type), record: toRow(user, r) };
}

const LINK_COLUMN: Record<LinkKey, "accountId" | "contactId" | "opportunityId"> = {
  account: "accountId",
  contact: "contactId",
  deal: "opportunityId",
};

/** The account, person or deal a drawer is showing, if the user may see it. */
async function linkTarget(
  db: TenantClient,
  user: SessionUser,
  link: LinkKey,
  id: string,
): Promise<{ ref: LinkRef; person: LinkRef | null } | null> {
  if (link === "account") {
    const a = await db.account.findFirst({
      where: { id, AND: [accountReadFilter(user)] },
      select: {
        id: true,
        name: true,
        kind: true,
        contacts: { take: 2, select: { id: true, firstName: true, lastName: true } },
      },
    });
    if (!a) return null;
    // A person served on their own is an account with one contact: that person.
    const sole = a.kind === "PERSON" && a.contacts.length === 1 ? a.contacts[0]! : null;
    return {
      ref: { id: a.id, name: a.name },
      person: sole && { id: sole.id, name: `${sole.firstName} ${sole.lastName}`.trim() },
    };
  }
  if (link === "contact") {
    const c = await db.contact.findFirst({
      where: { id, account: accountReadFilter(user) },
      select: { id: true, firstName: true, lastName: true },
    });
    return c && { ref: { id: c.id, name: `${c.firstName} ${c.lastName}`.trim() }, person: null };
  }
  const o = await db.opportunity.findFirst({
    where: { id, AND: [opportunityReadFilter(user)] },
    select: { id: true, name: true },
  });
  return o && { ref: o, person: null };
}

/**
 * The records linked to one account, person or deal, grouped by type, for its drawer. Each
 * active type that can be linked there is listed even with no records yet, so the drawer can
 * offer to add one. An account stands for its people and deals too: it lists every type that
 * links to any of them, with the records that carry the account.
 */
export async function listLinkedRecords(
  user: SessionUser,
  link: LinkKey,
  id: string,
): Promise<LinkedView> {
  assertCan(user, "records.view");
  const db = tenantDb(user.organisationId);
  const types = (await loadRecordTypes(db)).filter((t) =>
    link === "account" ? t.links.length > 0 : t.links.includes(link),
  );
  if (!types.length) return { groups: [], canAdd: false };
  const target = await linkTarget(db, user, link, id);
  if (!target) return { groups: [], canAdd: false };
  const rows = await db.customRecord.findMany({
    where: {
      typeId: { in: types.map((t) => t.id) },
      [LINK_COLUMN[link]]: id,
      AND: [recordReadFilter(user)],
    },
    orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
    take: 200,
    select: { ...RECORD, typeId: true },
  });
  return {
    groups: types.map((t) => ({
      type: {
        key: t.key,
        nameOne: t.nameOne,
        nameMany: t.nameMany,
        links: t.links,
        fields: t.fields,
      },
      records: rows.filter((r) => r.typeId === t.id).map((r) => toRow(user, r)),
      // How a record added from here is linked: to this record when the type allows it; on a
      // person's own page, to the person; otherwise the form asks.
      addAs: t.links.includes(link)
        ? { link, ref: target.ref }
        : target.person && t.links.includes("contact")
          ? { link: "contact" as const, ref: target.person }
          : null,
    })),
    canAdd: can(user, "records.edit"),
  };
}

/** What a link picker offers as the user types: accounts, people or deals they may see. */
export async function searchLinkTargets(
  user: SessionUser,
  link: LinkKey,
  q: string,
): Promise<LinkOption[]> {
  assertCan(user, "records.view");
  const term = q.trim().slice(0, 80);
  if (term.length < 2) return [];
  const db = tenantDb(user.organisationId);
  const contains = { contains: term, mode: "insensitive" } as const;
  if (link === "account") {
    const rows = await db.account.findMany({
      where: { AND: [accountReadFilter(user), { name: contains }] },
      orderBy: { name: "asc" },
      take: 8,
      select: { id: true, name: true, city: true },
    });
    return rows.map((a) => ({ id: a.id, name: a.name, hint: a.city }));
  }
  if (link === "contact") {
    const words = term.split(/\s+/).filter(Boolean);
    const rows = await db.contact.findMany({
      where: {
        account: accountReadFilter(user),
        AND: words.map((w) => ({
          OR: [
            { firstName: { contains: w, mode: "insensitive" as const } },
            { lastName: { contains: w, mode: "insensitive" as const } },
          ],
        })),
      },
      orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
      take: 8,
      select: {
        id: true,
        firstName: true,
        lastName: true,
        account: { select: { name: true, kind: true } },
      },
    });
    return rows.map((c) => ({
      id: c.id,
      name: `${c.firstName} ${c.lastName}`.trim(),
      // A person on their own is their own account: naming it again says nothing.
      hint: c.account.kind === "PERSON" ? null : c.account.name,
    }));
  }
  const rows = await db.opportunity.findMany({
    where: { AND: [opportunityReadFilter(user), { name: contains }] },
    orderBy: { updatedAt: "desc" },
    take: 8,
    select: { id: true, name: true, account: { select: { name: true } } },
  });
  return rows.map((o) => ({ id: o.id, name: o.name, hint: o.account.name }));
}
