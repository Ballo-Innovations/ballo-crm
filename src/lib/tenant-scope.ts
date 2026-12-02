import { Prisma } from "@prisma/client";

/**
 * Tenant scoping (ADR-005), as a pure function so it is unit-tested without a database:
 * given a Prisma call on a business table, return the same call pinned to one organisation.
 * Reads, updates and deletes get `organisationId` in their `where`; creates get it in their
 * data, including records created inside a parent write. `src/lib/tenant-db.ts` applies it.
 */

type Args = Record<string, unknown>;
type Field = { name: string; kind: string; type: string; ownsKey: boolean };

const MODELS = new Map<string, Field[]>(
  Prisma.dmmf.datamodel.models.map((model) => [
    model.name,
    model.fields.map((f) => ({
      name: f.name,
      kind: f.kind,
      type: f.type,
      // A relation whose foreign key is a column of this table (`account` on Contact).
      ownsKey: (f.relationFromFields?.length ?? 0) > 0,
    })),
  ]),
);

/** A table that belongs to an organisation: it carries `organisationId`. */
export function isTenantModel(model: string): boolean {
  return MODELS.get(model)?.some((f) => f.name === "organisationId") ?? false;
}

const FILTERED = new Set([
  "findUnique",
  "findUniqueOrThrow",
  "findFirst",
  "findFirstOrThrow",
  "findMany",
  "count",
  "aggregate",
  "groupBy",
  "update",
  "updateMany",
  "updateManyAndReturn",
  "delete",
  "deleteMany",
  "upsert",
]);

/** Lookups whose `where` must stay a unique key; on users these are left to the caller. */
const UNIQUE_LOOKUPS = new Set(["findUnique", "findUniqueOrThrow", "update", "delete", "upsert"]);

function isObject(value: unknown): value is Args {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function relationsOf(model: string): Map<string, string> {
  const fields = MODELS.get(model) ?? [];
  return new Map(fields.filter((f) => f.kind === "object").map((f) => [f.name, f.type]));
}

/** Each of one-or-many records, mapped; keeps the single/array shape the caller used. */
function each(value: unknown, map: (row: Args) => Args): unknown {
  if (Array.isArray(value)) return value.map((row) => (isObject(row) ? map(row) : row));
  return isObject(value) ? map(value) : value;
}

/** Writes nested under a relation field: stamp what they create, descend into what they update. */
function scopeNested(target: string, nested: Args, organisationId: string): Args {
  const out: Args = { ...nested };
  const create = (row: Args) => stamp(target, row, organisationId);
  const update = (row: Args) => descend(target, row, organisationId);
  if ("create" in out) out.create = each(out.create, create);
  if (isObject(out.createMany)) {
    out.createMany = { ...out.createMany, data: each(out.createMany.data, create) };
  }
  if ("connectOrCreate" in out) {
    out.connectOrCreate = each(out.connectOrCreate, (row) => ({
      ...row,
      create: each(row.create, create),
    }));
  }
  if ("upsert" in out) {
    out.upsert = each(out.upsert, (row) => ({
      ...row,
      create: each(row.create, create),
      update: each(row.update, update),
    }));
  }
  if ("update" in out) {
    // To-one: the data itself. To-many: `{ where, data }` rows.
    out.update = each(out.update, (row) =>
      isObject(row.data) && "where" in row ? { ...row, data: update(row.data) } : update(row),
    );
  }
  return out;
}

/** Data for an update: nothing to stamp on the row itself, but it may create related records. */
function descend(model: string, data: Args, organisationId: string): Args {
  const relations = relationsOf(model);
  const out: Args = { ...data };
  for (const [key, value] of Object.entries(data)) {
    const target = relations.get(key);
    if (target && isObject(value)) out[key] = scopeNested(target, value, organisationId);
  }
  return out;
}

/** Data for a create: the row's own organisation, then the same for anything created inside it. */
function stamp(model: string, data: Args, organisationId: string): Args {
  const out = descend(model, data, organisationId);
  if (!isTenantModel(model)) return out;
  // Prisma does not allow mixing relation objects with raw foreign keys in one create: once a
  // parent is given as `{ connect }` the organisation must be too. Children created inside
  // (`contacts: { create }`) do not count, they are allowed either way.
  const parents = new Set(
    (MODELS.get(model) ?? []).filter((f) => f.kind === "object" && f.ownsKey).map((f) => f.name),
  );
  const usesRelations = Object.entries(data).some(
    ([key, value]) => key !== "organisation" && parents.has(key) && isObject(value),
  );
  delete out.organisationId;
  delete out.organisation;
  if (usesRelations) out.organisation = { connect: { id: organisationId } };
  else out.organisationId = organisationId;
  return out;
}

export function scopeArgs(
  model: string,
  operation: string,
  args: Args | undefined,
  organisationId: string,
): Args {
  const out: Args = { ...args };
  // People are platform-wide (one email, several organisations), but through the tenant client
  // an organisation reaches only its own members, whatever else the filter says.
  if (model === "User" && FILTERED.has(operation) && !UNIQUE_LOOKUPS.has(operation)) {
    out.where = {
      AND: [isObject(out.where) ? out.where : {}, { memberships: { some: { organisationId } } }],
    };
    return out;
  }
  if (!isTenantModel(model)) return out;

  if (FILTERED.has(operation)) {
    out.where = { ...(isObject(out.where) ? out.where : {}), organisationId };
  }
  if (operation === "create") out.data = each(out.data, (row) => stamp(model, row, organisationId));
  if (operation === "createMany" || operation === "createManyAndReturn") {
    out.data = each(out.data, (row) => stamp(model, row, organisationId));
  }
  if (operation === "upsert") {
    out.create = each(out.create, (row) => stamp(model, row, organisationId));
    out.update = each(out.update, (row) => descend(model, row, organisationId));
  }
  if (operation === "update" || operation === "updateMany" || operation === "updateManyAndReturn") {
    out.data = each(out.data, (row) => descend(model, row, organisationId));
  }
  return out;
}
