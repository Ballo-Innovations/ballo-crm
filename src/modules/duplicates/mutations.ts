// duplicates module - writes (E18-04): merging two records, and filling an existing record's
// blanks from a new one instead of creating a duplicate.

import "server-only";

import { Prisma, Role, Sector } from "@prisma/client";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { accountReadFilter, assertCan, canEditRecord } from "@/lib/rbac";
import { tenantDb, type TenantClient } from "@/lib/tenant-db";
import { parseInput } from "@/lib/validation";
import { normalizePhone } from "@/modules/accounts/phone";
import { rollUpAccountHealth } from "@/modules/intelligence/mutations";
import { leadReadFilter } from "@/modules/pipeline/queries";
import { canEditLead } from "@/modules/pipeline/service";

import { MERGE_FIELDS } from "./queries";
import { mergeSchema, type DuplicateEntity, type MergeResult } from "./types";

const MODEL: Record<DuplicateEntity, "Lead" | "Contact" | "Account"> = {
  LEAD: "Lead",
  CONTACT: "Contact",
  ACCOUNT: "Account",
};

type Link = { model: string; delegate: string; fk: string; uniques: string[][]; unique: boolean };

/**
 * Every table that points at a lead, contact or account, read from the schema, so a relation
 * added later is moved too. `uniques` are the compound keys that hold the pointer.
 */
function linksTo(target: string): Link[] {
  const out: Link[] = [];
  for (const m of Prisma.dmmf.datamodel.models) {
    for (const f of m.fields) {
      const fk = f.relationFromFields?.[0];
      if (f.kind !== "object" || f.type !== target || !fk) continue;
      const column = m.fields.find((x) => x.name === fk);
      out.push({
        model: m.name,
        delegate: m.name.charAt(0).toLowerCase() + m.name.slice(1),
        fk,
        uniques: m.uniqueFields.filter((u) => u.includes(fk)).map((u) => [...u]),
        unique: Boolean(column?.isUnique),
      });
    }
  }
  return out;
}

type Delegate = {
  findMany(args: unknown): Promise<Record<string, unknown>[]>;
  updateMany(args: unknown): Promise<{ count: number }>;
  deleteMany(args: unknown): Promise<{ count: number }>;
  count(args: unknown): Promise<number>;
};
const delegateOf = (tx: TenantClient, name: string) =>
  (tx as unknown as Record<string, Delegate>)[name]!;

/**
 * Points every related row at the kept record. Where a compound key would then hold twice (the
 * same segment, campaign or deal committee), the merged record's row is dropped; a one-to-one
 * row (an account plan) is kept from the kept record when it has one. Returns rows moved per table.
 */
async function moveRelations(
  tx: TenantClient,
  target: string,
  keptId: string,
  mergedId: string,
): Promise<Record<string, number>> {
  const moved: Record<string, number> = {};
  for (const link of linksTo(target)) {
    const d = delegateOf(tx, link.delegate);
    if (link.unique) {
      if ((await d.count({ where: { [link.fk]: keptId } })) > 0) {
        await d.deleteMany({ where: { [link.fk]: mergedId } });
        continue;
      }
    }
    for (const unique of link.uniques) {
      const others = unique.filter((c) => c !== link.fk);
      const kept = await d.findMany({
        where: { [link.fk]: keptId },
        select: Object.fromEntries(others.map((c) => [c, true])),
      });
      if (kept.length) {
        await d.deleteMany({
          where: {
            [link.fk]: mergedId,
            OR: kept.map((row) => Object.fromEntries(others.map((c) => [c, row[c]]))),
          },
        });
      }
    }
    const { count } = await d.updateMany({
      where: { [link.fk]: mergedId },
      data: { [link.fk]: keptId },
    });
    if (count) moved[link.model] = count;
  }
  return moved;
}

/** Loads a record the user may edit, or refuses. */
async function editable(user: SessionUser, entity: DuplicateEntity, id: string) {
  const db = tenantDb(user.organisationId);
  if (entity === "LEAD") {
    const lead = await db.lead.findFirst({ where: { AND: [await leadReadFilter(user), { id }] } });
    if (!lead) throw new AppError("NOT_FOUND", "One of those leads isn't available.");
    if (!canEditLead(user, { ownerId: lead.ownerId })) {
      throw new AppError("FORBIDDEN", "You can merge only leads you can edit.");
    }
    return lead as Record<string, unknown> & { id: string };
  }
  if (entity === "CONTACT") {
    const contact = await db.contact.findFirst({
      where: { id, account: accountReadFilter(user) },
      include: { account: { select: { ownerId: true } } },
    });
    if (!contact) throw new AppError("NOT_FOUND", "One of those contacts isn't available.");
    if (!canEditRecord(user, { ownerId: contact.account.ownerId })) {
      throw new AppError("FORBIDDEN", "You can merge only contacts on accounts you can edit.");
    }
    const { account: _account, ...row } = contact;
    return row as Record<string, unknown> & { id: string };
  }
  const account = await db.account.findFirst({ where: { AND: [accountReadFilter(user), { id }] } });
  if (!account) throw new AppError("NOT_FOUND", "One of those accounts isn't available.");
  if (!canEditRecord(user, { ownerId: account.ownerId })) {
    throw new AppError("FORBIDDEN", "You can merge only accounts you can edit.");
  }
  return account as Record<string, unknown> & { id: string };
}

export type MergeDeps = {
  /** Tests: fail inside the transaction, after the rows moved. */ failAfterMove?: boolean;
};

/**
 * Merges `mergeId` into `keepId`: the chosen field values go onto the kept record, every
 * related row moves to it, the merged record is deleted and a snapshot of it goes to MergeLog;
 * all in one transaction. Both records must be in the user's organisation and editable by them;
 * two accounts that both have signed contracts need an ADMIN. Audited.
 */
export async function mergeRecords(
  user: SessionUser,
  raw: unknown,
  deps: MergeDeps = {},
): Promise<MergeResult> {
  assertCan(user, "records.edit");
  const input = parseInput(mergeSchema, raw);
  if (input.keepId === input.mergeId) {
    throw new AppError("VALIDATION", "Pick two different records to merge.");
  }
  const keep = await editable(user, input.entity, input.keepId);
  const merge = await editable(user, input.entity, input.mergeId);
  const db = tenantDb(user.organisationId);

  if (input.entity === "ACCOUNT" && user.role !== Role.ADMIN) {
    const signed = await db.contract.groupBy({
      by: ["accountId"],
      where: { accountId: { in: [keep.id, merge.id] }, status: "SIGNED" },
    });
    if (signed.length === 2) {
      throw new AppError(
        "FORBIDDEN",
        "Both accounts have signed contracts, so an admin must merge them.",
      );
    }
  }

  const allowed = new Set(MERGE_FIELDS[input.entity].map((f) => f.key));
  const data: Record<string, unknown> = {};
  for (const [field, side] of Object.entries(input.take)) {
    if (side === "merge" && allowed.has(field)) data[field] = merge[field] ?? null;
  }
  // A required field is never emptied by taking a blank.
  for (const k of [
    "company",
    "contactName",
    "firstName",
    "lastName",
    "name",
    "sector",
    "ownerId",
  ]) {
    if (k in data && (data[k] === null || data[k] === "")) {
      if (input.entity !== "LEAD" || k !== "ownerId") delete data[k];
    }
  }

  const model = MODEL[input.entity];
  const result = await withAudit<MergeResult>(
    {
      actor: user,
      entity: model,
      entityId: keep.id,
      action: "UPDATE",
      before: keep,
      after: (r: MergeResult) => ({ ...data, mergedFrom: merge.id, moved: r.moved }),
    },
    () =>
      db.$transaction(async (tx) => {
        const moved = await moveRelations(tx, model, keep.id, merge.id);
        if (input.entity === "ACCOUNT") {
          const { count } = await tx.lead.updateMany({
            where: { convertedAccountId: merge.id },
            data: { convertedAccountId: keep.id },
          });
          if (count) moved["Lead (converted)"] = count;
        }
        if (deps.failAfterMove) throw new Error("merge failed on purpose");
        if (Object.keys(data).length) {
          await delegateOf(tx, model.charAt(0).toLowerCase() + model.slice(1)).updateMany({
            where: { id: keep.id },
            data,
          });
        }
        await delegateOf(tx, model.charAt(0).toLowerCase() + model.slice(1)).deleteMany({
          where: { id: merge.id },
        });
        await tx.mergeLog.create({
          data: {
            entity: model,
            keptId: keep.id,
            mergedId: merge.id,
            snapshot: JSON.parse(
              JSON.stringify({ merged: merge, taken: data, moved }, (_k, v: unknown) =>
                typeof v === "bigint" ? v.toString() : v,
              ),
            ) as Prisma.InputJsonValue,
            byId: user.id,
          },
        });
        return { keptId: keep.id, mergedId: merge.id, moved };
      }),
  );
  if (input.entity === "ACCOUNT") {
    await rollUpAccountHealth(db, { accountIds: [keep.id] }).catch(() => null);
  }
  return result;
}

const FILLABLE: Record<"LEAD" | "CONTACT", string[]> = {
  LEAD: ["contactName", "email", "phone", "sector", "source", "notes"],
  CONTACT: ["title", "email", "phone"],
};

/**
 * The Merge choice on the duplicate warning: instead of creating a second record, the new
 * details go into the existing one, filling only what it has blank. Audited.
 */
export async function fillBlanks(
  user: SessionUser,
  entity: "LEAD" | "CONTACT",
  existingId: string,
  raw: Record<string, unknown>,
): Promise<{ id: string; filled: string[] }> {
  assertCan(user, "records.edit");
  const existing = await editable(user, entity, existingId);
  const data: Record<string, unknown> = {};
  for (const k of FILLABLE[entity]) {
    const v = typeof raw[k] === "string" ? (raw[k] as string).trim() : "";
    if (v && (existing[k] === null || existing[k] === "")) data[k] = v;
  }
  if (entity === "LEAD" && typeof data.sector === "string") {
    if (!Object.values(Sector).includes(data.sector as never)) delete data.sector;
  }
  if (typeof data.phone === "string") {
    const phone = normalizePhone(data.phone);
    if (phone) data.phone = phone;
    else delete data.phone;
  }
  const filled = Object.keys(data);
  if (!filled.length) return { id: existingId, filled };
  const db = tenantDb(user.organisationId);
  const model = MODEL[entity];
  await withAudit(
    {
      actor: user,
      entity: model,
      entityId: existingId,
      action: "UPDATE",
      before: existing,
      after: data,
    },
    () =>
      delegateOf(db, model.charAt(0).toLowerCase() + model.slice(1)).updateMany({
        where: { id: existingId },
        data,
      }),
  );
  return { id: existingId, filled };
}
