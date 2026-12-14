// recordtypes module - writes (E22, ADR-008). Admins define the types; people who may edit
// records add and change the records. Each write checks the role, validates and is audited.

import "server-only";

import type { Prisma } from "@prisma/client";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { organisationPlan } from "@/lib/organisation";
import { recordTypeLimit } from "@/lib/plans";
import { accountReadFilter, assertCan, opportunityReadFilter } from "@/lib/rbac";
import { tenantDb, type TenantClient } from "@/lib/tenant-db";
import { parseInput } from "@/lib/validation";

import { loadRecordTypes, mayEditRecord, toTypeDef } from "./queries";
import { planFields, recordValues, typeKeyFromName } from "./service";
import {
  recordInputSchema,
  recordTypeInputSchema,
  type LinkKey,
  type RecordInput,
  type RecordTypeDef,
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

async function findType(db: TenantClient, id: string): Promise<RecordTypeDef> {
  const row = await db.recordType.findFirst({ where: { id }, select: TYPE });
  if (!row) throw new AppError("NOT_FOUND", "That record type isn't available.");
  return toTypeDef(row);
}

/** Another type already uses one of these names: two menu entries would read the same. */
function assertNamesFree(
  types: readonly RecordTypeDef[],
  input: { nameOne: string; nameMany: string },
  selfId?: string,
): void {
  const clash = types.find(
    (t) => t.id !== selfId && t.nameMany.toLowerCase() === input.nameMany.toLowerCase(),
  );
  if (clash) {
    throw new AppError("CONFLICT", `You already have ${clash.nameMany}.`, {
      nameMany: "Pick another name.",
    });
  }
}

function fieldsOrThrow(existing: RecordTypeDef["fields"], input: Parameters<typeof planFields>[1]) {
  const plan = planFields(existing, input);
  if (!plan.ok) {
    throw new AppError("VALIDATION", plan.message, { [`fields.${plan.index}.type`]: plan.message });
  }
  return plan;
}

/** Adds a record type with its links and fields, within the plan's limit. ADMIN. */
export async function createRecordType(user: SessionUser, raw: unknown): Promise<RecordTypeDef> {
  assertCan(user, "admin.manage");
  const input = parseInput(recordTypeInputSchema, raw);
  const db = tenantDb(user.organisationId);
  const [types, plan] = await Promise.all([
    loadRecordTypes(db, { withArchived: true }),
    organisationPlan(user.organisationId).then((p) => p ?? "STARTER"),
  ]);
  const limit = recordTypeLimit(plan);
  if (limit !== null && types.length >= limit) {
    throw new AppError(
      "FORBIDDEN",
      `Your plan allows ${limit} record types. Delete one or move up a plan to add more.`,
    );
  }
  assertNamesFree(types, input);
  const { fields } = fieldsOrThrow([], input.fields);
  const key = typeKeyFromName(input.nameMany, new Set(types.map((t) => t.key)));
  const order = types.reduce((m, t) => Math.max(m, t.order + 1), 0);
  return withAudit<RecordTypeDef>(
    {
      actor: user,
      entity: "RecordType",
      entityId: (t) => t.id,
      action: "CREATE",
      after: (t: RecordTypeDef) => t,
    },
    async () =>
      toTypeDef(
        await db.recordType.create({
          data: {
            key,
            nameOne: input.nameOne,
            nameMany: input.nameMany,
            links: input.links,
            fields: fields as unknown as Prisma.InputJsonValue,
            order,
          },
          select: TYPE,
        }),
      ),
  );
}

/**
 * Saves a type's names, links and fields. Its key never changes. A field left out is removed,
 * and its values are deleted from every record of the type.
 */
export async function updateRecordType(
  user: SessionUser,
  id: string,
  raw: unknown,
): Promise<RecordTypeDef> {
  assertCan(user, "admin.manage");
  const input = parseInput(recordTypeInputSchema, raw);
  const db = tenantDb(user.organisationId);
  const [before, types] = await Promise.all([
    findType(db, id),
    loadRecordTypes(db, { withArchived: true }),
  ]);
  assertNamesFree(types, input, id);
  const { fields, removed } = fieldsOrThrow(before.fields, input.fields);
  return withAudit<RecordTypeDef>(
    {
      actor: user,
      entity: "RecordType",
      entityId: id,
      action: "UPDATE",
      before,
      after: (t: RecordTypeDef) => t,
    },
    () =>
      db.$transaction(async (tx) => {
        if (removed.length) {
          // Raw SQL is not scoped by the tenant client, so it names the organisation (ADR-005).
          await tx.$executeRaw`
            UPDATE "CustomRecord" SET "values" = "values" - ${removed}::text[]
            WHERE "organisationId" = ${user.organisationId} AND "typeId" = ${id}`;
        }
        return toTypeDef(
          await tx.recordType.update({
            where: { id },
            data: {
              nameOne: input.nameOne,
              nameMany: input.nameMany,
              links: input.links,
              fields: fields as unknown as Prisma.InputJsonValue,
            },
            select: TYPE,
          }),
        );
      }),
  );
}

/** Archives a type (out of the menu, records kept) or brings it back. */
export async function setRecordTypeArchived(
  user: SessionUser,
  id: string,
  archived: boolean,
): Promise<void> {
  assertCan(user, "admin.manage");
  const db = tenantDb(user.organisationId);
  const before = await findType(db, id);
  if (before.archived === archived) return;
  await withAudit(
    {
      actor: user,
      entity: "RecordType",
      entityId: id,
      action: "UPDATE",
      before: { archived: before.archived },
      after: { archived },
    },
    () => db.recordType.update({ where: { id }, data: { archived }, select: { id: true } }),
  );
}

/** Moves a type one place up or down in the menu. */
export async function moveRecordType(
  user: SessionUser,
  id: string,
  dir: "up" | "down",
): Promise<void> {
  assertCan(user, "admin.manage");
  const db = tenantDb(user.organisationId);
  const list = await loadRecordTypes(db);
  const i = list.findIndex((t) => t.id === id);
  const j = dir === "up" ? i - 1 : i + 1;
  if (i < 0 || j < 0 || j >= list.length) return;
  const order = list.map((t) => t.id);
  [order[i], order[j]] = [order[j]!, order[i]!];
  await withAudit(
    {
      actor: user,
      entity: "RecordType",
      entityId: id,
      action: "UPDATE",
      before: { order: i },
      after: { order: j },
    },
    () =>
      db.$transaction(
        order.map((tid, n) =>
          db.recordType.update({ where: { id: tid }, data: { order: n }, select: { id: true } }),
        ),
      ),
  );
}

/** Deletes a type that holds no records. One that does is archived instead. */
export async function deleteRecordType(user: SessionUser, id: string): Promise<void> {
  assertCan(user, "admin.manage");
  const db = tenantDb(user.organisationId);
  const before = await findType(db, id);
  const records = await db.customRecord.count({ where: { typeId: id } });
  if (records > 0) {
    throw new AppError(
      "CONFLICT",
      `${before.nameMany} holds ${records} ${records === 1 ? "record" : "records"}. Delete them first, or archive it to keep them.`,
    );
  }
  await withAudit(
    { actor: user, entity: "RecordType", entityId: id, action: "DELETE", before, after: null },
    () => db.recordType.delete({ where: { id }, select: { id: true } }),
  );
}

type Links = { accountId: string | null; contactId: string | null; opportunityId: string | null };

const LINK_FIELD: Record<LinkKey, keyof Links> = {
  account: "accountId",
  contact: "contactId",
  deal: "opportunityId",
};

/**
 * What a record is linked to, checked: each link must be one the type allows and a record the
 * user may see. A person or a deal brings its account with it, so the record follows the
 * account's visibility; an account named beside them must be that same one.
 */
async function resolveLinks(
  db: TenantClient,
  user: SessionUser,
  type: RecordTypeDef,
  input: RecordInput,
  current: Links,
): Promise<Links> {
  const wanted: Links = {
    accountId: input.accountId === undefined ? current.accountId : input.accountId,
    contactId: input.contactId === undefined ? current.contactId : input.contactId,
    opportunityId: input.opportunityId === undefined ? current.opportunityId : input.opportunityId,
  };
  for (const [link, field] of Object.entries(LINK_FIELD) as [LinkKey, keyof Links][]) {
    // A link the type stopped allowing stays on the records that have it, but cannot be set.
    if (wanted[field] && wanted[field] !== current[field] && !type.links.includes(link)) {
      throw new AppError("VALIDATION", "That link isn't offered for this record type.", {
        [field]: "That link isn't offered for this record type.",
      });
    }
  }
  const unavailable = (field: keyof Links) =>
    new AppError("VALIDATION", "Pick one from the list.", { [field]: "Pick one from the list." });

  let viaAccount: string | null = null;
  if (wanted.contactId) {
    const c = await db.contact.findFirst({
      where: { id: wanted.contactId, account: accountReadFilter(user) },
      select: { accountId: true },
    });
    if (!c) throw unavailable("contactId");
    viaAccount = c.accountId;
  }
  if (wanted.opportunityId) {
    const o = await db.opportunity.findFirst({
      where: { id: wanted.opportunityId, AND: [opportunityReadFilter(user)] },
      select: { accountId: true },
    });
    if (!o) throw unavailable("opportunityId");
    if (viaAccount && viaAccount !== o.accountId) {
      throw new AppError("VALIDATION", "That person and that deal belong to different accounts.", {
        opportunityId: "Pick one that belongs with the person.",
      });
    }
    viaAccount = o.accountId;
  }
  if (viaAccount) return { ...wanted, accountId: viaAccount };
  if (wanted.accountId) {
    const a = await db.account.findFirst({
      where: { id: wanted.accountId, AND: [accountReadFilter(user)] },
      select: { id: true },
    });
    if (!a) throw unavailable("accountId");
  }
  return wanted;
}

function valuesOrThrow(type: RecordTypeDef, raw: unknown, existing: unknown = {}) {
  const res = recordValues(type.fields, raw, existing);
  if (!res.ok) {
    throw new AppError(
      "VALIDATION",
      Object.values(res.fields)[0] ?? "Check the highlighted fields.",
      res.fields,
    );
  }
  return res.values;
}

/** Adds a record of one of the organisation's own types. */
export async function createRecord(
  user: SessionUser,
  typeKey: string,
  raw: unknown,
): Promise<{ id: string }> {
  assertCan(user, "records.edit");
  const db = tenantDb(user.organisationId);
  const row = await db.recordType.findFirst({
    where: { key: typeKey, archived: false },
    select: TYPE,
  });
  if (!row) throw new AppError("NOT_FOUND", "That record type isn't available.");
  const type = toTypeDef(row);
  const input = parseInput(recordInputSchema, raw);
  const values = valuesOrThrow(type, raw);
  const links = await resolveLinks(db, user, type, input, {
    accountId: null,
    contactId: null,
    opportunityId: null,
  });
  return withAudit(
    {
      actor: user,
      entity: "CustomRecord",
      entityId: (r: { id: string }) => r.id,
      action: "CREATE",
      after: () => ({ type: type.key, name: input.name, ...links, values }),
    },
    () =>
      db.customRecord.create({
        data: {
          typeId: type.id,
          name: input.name,
          ...links,
          values: values as Prisma.InputJsonValue,
          createdById: user.id,
        },
        select: { id: true },
      }),
  );
}

const EDITABLE = {
  id: true,
  name: true,
  values: true,
  accountId: true,
  contactId: true,
  opportunityId: true,
  createdById: true,
  account: { select: { ownerId: true } },
  type: { select: TYPE },
} as const;

async function editableRecord(db: TenantClient, user: SessionUser, id: string) {
  assertCan(user, "records.edit");
  const r = await db.customRecord.findFirst({
    where: {
      id,
      OR: [{ accountId: null }, { account: accountReadFilter(user) }],
    },
    select: EDITABLE,
  });
  if (!r) throw new AppError("NOT_FOUND", "That record isn't available.");
  if (!mayEditRecord(user, r)) {
    throw new AppError("FORBIDDEN", "You can't change this record.");
  }
  return r;
}

/** Changes a record's name, links or values. */
export async function updateRecord(
  user: SessionUser,
  id: string,
  raw: unknown,
): Promise<{ id: string }> {
  const db = tenantDb(user.organisationId);
  const before = await editableRecord(db, user, id);
  const type = toTypeDef(before.type);
  const input = parseInput(recordInputSchema, raw);
  const values = valuesOrThrow(type, raw, before.values);
  const links = await resolveLinks(db, user, type, input, {
    accountId: before.accountId,
    contactId: before.contactId,
    opportunityId: before.opportunityId,
  });
  const after = { name: input.name, ...links, values };
  return withAudit(
    {
      actor: user,
      entity: "CustomRecord",
      entityId: id,
      action: "UPDATE",
      before: {
        name: before.name,
        accountId: before.accountId,
        contactId: before.contactId,
        opportunityId: before.opportunityId,
        values: before.values,
      },
      after,
    },
    () =>
      db.customRecord.update({
        where: { id },
        data: { ...after, values: values as Prisma.InputJsonValue },
        select: { id: true },
      }),
  );
}

export async function deleteRecord(user: SessionUser, id: string): Promise<void> {
  const db = tenantDb(user.organisationId);
  const before = await editableRecord(db, user, id);
  await withAudit(
    {
      actor: user,
      entity: "CustomRecord",
      entityId: id,
      action: "DELETE",
      before: { type: before.type.key, name: before.name, values: before.values },
      after: null,
    },
    () => db.customRecord.delete({ where: { id }, select: { id: true } }),
  );
}
