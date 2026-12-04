import "server-only";

// customfields module - reads (E18-03). Values sit in each record's `customFields` JSON, so the
// filters and the text search read it with SQL; every such statement names the organisation
// itself, as the tenant client cannot scope raw SQL (ADR-005).

import { CustomFieldEntity, Prisma } from "@prisma/client";

import type { SessionUser } from "@/lib/auth";
import { organisationPlan } from "@/lib/organisation";
import { customFieldLimit } from "@/lib/plans";
import { assertCan } from "@/lib/rbac";
import { tenantDb, type TenantClient } from "@/lib/tenant-db";

import { sortDefs } from "./service";
import { BLANK, HAS_VALUE, type CustomFieldsView, type CustomFilter, type FieldDef } from "./types";

const DEF_FIELDS = {
  id: true,
  entity: true,
  key: true,
  label: true,
  type: true,
  options: true,
  required: true,
  order: true,
  active: true,
} as const;

/** The table behind each record type. Fixed names only: never built from input. */
export const CF_TABLE: Record<CustomFieldEntity, Prisma.Sql> = {
  LEAD: Prisma.raw('"Lead"'),
  ACCOUNT: Prisma.raw('"Account"'),
  CONTACT: Prisma.raw('"Contact"'),
  OPPORTUNITY: Prisma.raw('"Opportunity"'),
};

/** The organisation's fields, all record types or one, in their order. */
export async function loadDefs(
  db: TenantClient,
  entity?: CustomFieldEntity,
  opts: { activeOnly?: boolean } = {},
): Promise<FieldDef[]> {
  const rows = await db.customFieldDef.findMany({
    where: { ...(entity ? { entity } : {}), ...(opts.activeOnly ? { active: true } : {}) },
    select: DEF_FIELDS,
  });
  return sortDefs(rows);
}

/** Every active field, for the forms, drawers and lists (loaded once in the app layout). */
export async function listActiveDefs(user: SessionUser): Promise<FieldDef[]> {
  assertCan(user, "records.view");
  return loadDefs(tenantDb(user.organisationId), undefined, { activeOnly: true });
}

/** How many records of a type hold a value in each field. */
async function usedCounts(
  organisationId: string,
  entity: CustomFieldEntity,
  keys: readonly string[],
): Promise<Map<string, number>> {
  if (!keys.length) return new Map();
  const rows = await tenantDb(organisationId).$queryRaw<{ key: string; n: bigint }[]>`
    SELECT k.key, count(t.id) AS n
    FROM unnest(${[...keys]}::text[]) AS k(key)
    LEFT JOIN ${CF_TABLE[entity]} t
      ON t."organisationId" = ${organisationId} AND (t."customFields" -> k.key) IS NOT NULL
    GROUP BY k.key`;
  return new Map(rows.map((r) => [r.key, Number(r.n)]));
}

export async function countFieldValues(
  organisationId: string,
  def: Pick<FieldDef, "entity" | "key">,
): Promise<number> {
  return (await usedCounts(organisationId, def.entity, [def.key])).get(def.key) ?? 0;
}

/** Settings, Custom fields: one record type's fields with how many records use each. Admins. */
export async function listCustomFields(
  user: SessionUser,
  entity: CustomFieldEntity,
): Promise<CustomFieldsView> {
  assertCan(user, "admin.manage");
  const db = tenantDb(user.organisationId);
  const [defs, total, plan] = await Promise.all([
    loadDefs(db, entity),
    db.customFieldDef.count(),
    organisationPlan(user.organisationId).then((p) => p ?? "STARTER"),
  ]);
  const used = await usedCounts(
    user.organisationId,
    entity,
    defs.map((d) => d.key),
  );
  return {
    entity,
    fields: defs.map((d) => ({ ...d, used: used.get(d.key) ?? 0 })),
    total,
    limit: customFieldLimit(plan),
  };
}

/** One field's condition: any of the values picked. */
function fieldCondition(def: FieldDef, picked: readonly string[]): Prisma.Sql {
  const v = Prisma.sql`(t."customFields" -> ${def.key})`;
  const parts = picked.map((p) => {
    if (p === BLANK) return Prisma.sql`${v} IS NULL`;
    if (p === HAS_VALUE) return Prisma.sql`${v} IS NOT NULL`;
    if (def.type === "BOOLEAN") return Prisma.sql`${v} = ${p === "yes" ? "true" : "false"}::jsonb`;
    return Prisma.sql`(t."customFields" ->> ${def.key}) = ${p}`;
  });
  return Prisma.sql`(${Prisma.join(parts, " OR ")})`;
}

/**
 * Ids of the records of a type that pass the custom filters (every field, any value within
 * one), or null when there are none. The caller adds `{ id: { in } }` to its own scoped where.
 */
export async function customFilterIds(
  organisationId: string,
  entity: CustomFieldEntity,
  defs: readonly FieldDef[],
  filter: CustomFilter,
): Promise<string[] | null> {
  const conds = Object.entries(filter)
    .map(([key, picked]) => {
      const def = defs.find((d) => d.key === key && d.entity === entity && d.active);
      return def && picked.length ? fieldCondition(def, picked) : null;
    })
    .filter((c): c is Prisma.Sql => c !== null);
  if (!conds.length) return null;
  const rows = await tenantDb(organisationId).$queryRaw<{ id: string }[]>`
    SELECT t.id FROM ${CF_TABLE[entity]} t
    WHERE t."organisationId" = ${organisationId} AND ${Prisma.join(conds, " AND ")}`;
  return rows.map((r) => r.id);
}

/** Ids of the records whose text custom fields contain the word (the list and global search). */
export async function customTextIds(
  organisationId: string,
  entity: CustomFieldEntity,
  defs: readonly FieldDef[],
  word: string,
  limit = 500,
): Promise<string[]> {
  const keys = defs
    .filter((d) => d.entity === entity && d.active && d.type === "TEXT")
    .map((d) => d.key);
  if (!keys.length || !word.trim()) return [];
  const like = `%${word.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const rows = await tenantDb(organisationId).$queryRaw<{ id: string }[]>`
    SELECT t.id FROM ${CF_TABLE[entity]} t
    WHERE t."organisationId" = ${organisationId}
      AND ${Prisma.join(
        keys.map((k) => Prisma.sql`(t."customFields" ->> ${k}) ILIKE ${like}`),
        " OR ",
      )}
    LIMIT ${limit}`;
  return rows.map((r) => r.id);
}
