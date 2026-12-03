import "server-only";

// customfields module - writes (E18-03): admins define fields per record type; record saves
// validate and merge their values through `customValuesFor`. Every change is audited.

import { CustomFieldEntity, Prisma } from "@prisma/client";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { organisationPlan } from "@/lib/organisation";
import { customFieldLimit } from "@/lib/plans";
import { assertCan } from "@/lib/rbac";
import { tenantDb, type TenantClient } from "@/lib/tenant-db";
import { fieldErrors, parseInput } from "@/lib/validation";

import { CF_TABLE, countFieldValues, loadDefs } from "./queries";
import { buildValuesSchema, keyFromLabel, mergeValues, readCustomInput } from "./service";
import {
  CF_ENTITY_LABEL,
  defChangeSchema,
  defInputSchema,
  type CustomValues,
  type FieldDef,
} from "./types";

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

async function findDef(user: SessionUser, id: string): Promise<FieldDef> {
  const def = await tenantDb(user.organisationId).customFieldDef.findFirst({
    where: { id },
    select: DEF_FIELDS,
  });
  if (!def) throw new AppError("NOT_FOUND", "That field isn't available.");
  return def;
}

/** Adds a field to one record type, within the plan's limit. ADMIN. */
export async function createCustomField(user: SessionUser, raw: unknown): Promise<FieldDef> {
  assertCan(user, "admin.manage");
  const input = parseInput(defInputSchema, raw);
  const db = tenantDb(user.organisationId);
  const [plan, total, existing] = await Promise.all([
    organisationPlan(user.organisationId).then((p) => p ?? "STARTER"),
    db.customFieldDef.count(),
    db.customFieldDef.findMany({
      where: { entity: input.entity },
      select: { key: true, label: true, order: true },
    }),
  ]);
  const limit = customFieldLimit(plan);
  if (limit !== null && total >= limit) {
    throw new AppError(
      "FORBIDDEN",
      `Your plan allows ${limit} custom fields. Delete one or move up a plan to add more.`,
    );
  }
  if (existing.some((d) => d.label.toLowerCase() === input.label.toLowerCase())) {
    throw new AppError(
      "CONFLICT",
      `There is already a ${input.label} field on ${CF_ENTITY_LABEL[input.entity].many.toLowerCase()}.`,
      {
        label: "Pick another name.",
      },
    );
  }
  const key = keyFromLabel(input.label, new Set(existing.map((d) => d.key)));
  const order = existing.reduce((m, d) => Math.max(m, d.order + 1), 0);
  return withAudit<FieldDef>(
    {
      actor: user,
      entity: "CustomFieldDef",
      entityId: (d) => d.id,
      action: "CREATE",
      after: (d: FieldDef) => d,
    },
    () =>
      db.customFieldDef.create({
        data: {
          entity: input.entity,
          key,
          label: input.label,
          type: input.type,
          required: input.required,
          options: input.type === "SELECT" ? input.options : [],
          order,
        },
        select: DEF_FIELDS,
      }),
  );
}

/** Renames a field, makes it required or not, changes its choices, or switches it off/on. */
export async function updateCustomField(
  user: SessionUser,
  id: string,
  raw: unknown,
): Promise<FieldDef> {
  assertCan(user, "admin.manage");
  const before = await findDef(user, id);
  const change = parseInput(defChangeSchema, raw);
  const data: Prisma.CustomFieldDefUpdateInput = {};
  if (change.label !== undefined) data.label = change.label;
  if (change.required !== undefined) data.required = change.required;
  if (change.active !== undefined) data.active = change.active;
  if (change.options !== undefined && before.type === "SELECT") {
    const lower = change.options.map((o) => o.toLowerCase());
    if (change.options.length < 2 || new Set(lower).size !== lower.length) {
      throw new AppError("VALIDATION", "Give at least two different choices.", {
        options: "Give at least two different choices.",
      });
    }
    data.options = change.options;
  }
  return withAudit<FieldDef>(
    {
      actor: user,
      entity: "CustomFieldDef",
      entityId: id,
      action: "UPDATE",
      before,
      after: (d: FieldDef) => d,
    },
    () =>
      tenantDb(user.organisationId).customFieldDef.update({
        where: { id },
        data,
        select: DEF_FIELDS,
      }),
  );
}

/** Moves a field one place up or down among its record type's fields. */
export async function moveCustomField(
  user: SessionUser,
  id: string,
  dir: "up" | "down",
): Promise<void> {
  assertCan(user, "admin.manage");
  const def = await findDef(user, id);
  const db = tenantDb(user.organisationId);
  const list = await loadDefs(db, def.entity);
  const i = list.findIndex((d) => d.id === id);
  const j = dir === "up" ? i - 1 : i + 1;
  if (i < 0 || j < 0 || j >= list.length) return;
  const order = list.map((d) => d.id);
  [order[i], order[j]] = [order[j]!, order[i]!];
  await withAudit(
    {
      actor: user,
      entity: "CustomFieldDef",
      entityId: id,
      action: "UPDATE",
      before: { order: def.order },
      after: { order: j },
    },
    () =>
      db.$transaction(
        order.map((fid, n) =>
          db.customFieldDef.update({
            where: { id: fid },
            data: { order: n },
            select: { id: true },
          }),
        ),
      ),
  );
}

/** Deletes a field and its values on every record. The caller has confirmed the count. */
export async function deleteCustomField(
  user: SessionUser,
  id: string,
): Promise<{ cleared: number }> {
  assertCan(user, "admin.manage");
  const def = await findDef(user, id);
  const used = await countFieldValues(user.organisationId, def);
  const db = tenantDb(user.organisationId);
  return withAudit(
    {
      actor: user,
      entity: "CustomFieldDef",
      entityId: id,
      action: "DELETE",
      before: { ...def, used },
    },
    () =>
      db.$transaction(async (tx) => {
        const cleared = await tx.$executeRaw`
          UPDATE ${CF_TABLE[def.entity]}
          SET "customFields" = "customFields" - ${def.key}
          WHERE "organisationId" = ${user.organisationId} AND ("customFields" -> ${def.key}) IS NOT NULL`;
        await tx.customFieldDef.delete({ where: { id } });
        return { cleared };
      }),
  );
}

/**
 * The custom values to store with a record save, or undefined when the save names none (an
 * API call without `customFields`, a stage move): then nothing changes and a field made
 * required later does not stop it. When it names some (the record's form always does), they
 * are checked against the organisation's active fields, required ones included.
 */
export async function customValuesFor(
  db: TenantClient,
  entity: CustomFieldEntity,
  raw: unknown,
  existing: unknown = {},
): Promise<CustomValues | undefined> {
  const { provided, values } = readCustomInput(raw);
  if (!provided) return undefined;
  const defs = (await loadDefs(db, entity, { activeOnly: true })) as FieldDef[];
  const parsed = buildValuesSchema(defs, { enforceRequired: true }).safeParse(values);
  if (!parsed.success) {
    const fields = fieldErrors(parsed.error);
    throw new AppError(
      "VALIDATION",
      Object.values(fields)[0] ?? "Check the custom fields.",
      fields,
    );
  }
  return mergeValues(existing, parsed.data);
}

/** For a record's create/update `data`: the JSON to store, or nothing when unchanged. */
export function customFieldsData(
  values: CustomValues | undefined,
): { customFields: Prisma.InputJsonValue } | Record<string, never> {
  return values === undefined ? {} : { customFields: values as Prisma.InputJsonValue };
}
