// files module - the checked, audited writes (E15-06). Files are stored under the
// organisation's prefix in the object store; the row says which record they are on.

import "server-only";

import { randomUUID } from "node:crypto";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { assertCan } from "@/lib/rbac";
import { tenantDb, type TenantClient } from "@/lib/tenant-db";
import { parseInput } from "@/lib/validation";
import { fileStore, type FileStore } from "@/modules/contracts/storage";

import { ON, openRecord, targetOf } from "./access";
import {
  MAX_FILES_PER_RECORD,
  checkFile,
  cleanName,
  extensionOf,
  storageKey,
  type FileTarget,
} from "./service";
import { fileTargetSchema, renameFileSchema } from "./types";

const FILE_FIELDS = { id: true, name: true, size: true, mime: true } as const;

/** Stores a file on a lead, deal or account. Refused files say why; nothing is stored then. */
export async function uploadFile(
  user: SessionUser,
  rawTarget: unknown,
  file: { name: string; type: string; size: number; bytes: Uint8Array },
  deps: { store?: FileStore } = {},
) {
  assertCan(user, "records.edit");
  const store = deps.store ?? fileStore;
  const db = tenantDb(user.organisationId);
  const target = parseInput(fileTargetSchema, rawTarget) as FileTarget;
  const { canEdit } = await openRecord(db, user, target);
  if (!canEdit) {
    throw new AppError("FORBIDDEN", "Only the record's owner or a manager can add files to it.");
  }
  const check = checkFile({ name: file.name, size: file.bytes.byteLength, type: file.type });
  if (!check.ok) throw new AppError("VALIDATION", check.reason, { file: check.reason });
  const count = await db.attachment.count({ where: ON[target.type](target.id) });
  if (count >= MAX_FILES_PER_RECORD) {
    const message = `A record can hold up to ${MAX_FILES_PER_RECORD} files. Delete one first.`;
    throw new AppError("VALIDATION", message, { file: message });
  }
  const key = storageKey(user.organisationId, randomUUID());
  await store.put(key, file.bytes, check.mime);
  try {
    return await withAudit(
      {
        actor: user,
        entity: "Attachment",
        entityId: (f: { id: string }) => f.id,
        action: "CREATE",
        after: (f: Record<string, unknown>) => ({ ...f, on: target }),
      },
      () =>
        db.attachment.create({
          data: {
            ...ON[target.type](target.id),
            storageKey: key,
            name: check.name,
            size: file.bytes.byteLength,
            mime: check.mime,
            uploadedById: user.id,
          },
          select: FILE_FIELDS,
        }),
    );
  } catch (err) {
    await store.remove(key).catch(() => undefined);
    throw err;
  }
}

async function editableFile(db: TenantClient, user: SessionUser, id: string) {
  const file = await db.attachment.findUnique({
    where: { id: String(id) },
    select: {
      ...FILE_FIELDS,
      storageKey: true,
      uploadedById: true,
      leadId: true,
      opportunityId: true,
      accountId: true,
    },
  });
  if (!file) throw new AppError("NOT_FOUND", "That file isn't available.");
  const { canEdit } = await openRecord(db, user, targetOf(file));
  if (!canEdit && file.uploadedById !== user.id) {
    throw new AppError(
      "FORBIDDEN",
      "Only the record's owner, a manager or whoever added the file can change it.",
    );
  }
  return file;
}

/** Renames a file; its type stays what it was (the extension is kept). */
export async function renameFile(user: SessionUser, id: string, raw: unknown) {
  assertCan(user, "records.edit");
  const db = tenantDb(user.organisationId);
  const file = await editableFile(db, user, id);
  const { name } = parseInput(renameFileSchema, raw);
  const ext = extensionOf(file.name);
  const typed = cleanName(name);
  const next = extensionOf(typed) === ext ? typed : cleanName(`${typed}.${ext}`);
  return withAudit(
    {
      actor: user,
      entity: "Attachment",
      entityId: file.id,
      action: "UPDATE",
      before: { name: file.name },
      after: { name: next },
    },
    () =>
      db.attachment.update({ where: { id: file.id }, data: { name: next }, select: FILE_FIELDS }),
  );
}

/** Deletes a file: the row and the stored object. */
export async function deleteFile(user: SessionUser, id: string, deps: { store?: FileStore } = {}) {
  assertCan(user, "records.edit");
  const store = deps.store ?? fileStore;
  const db = tenantDb(user.organisationId);
  const file = await editableFile(db, user, id);
  await withAudit(
    {
      actor: user,
      entity: "Attachment",
      entityId: file.id,
      action: "DELETE",
      before: { name: file.name, size: file.size, on: targetOf(file) },
    },
    () => db.attachment.delete({ where: { id: file.id }, select: { id: true } }),
  );
  // The row is gone, so the file is unreachable; a store hiccup leaves an orphan, not an error.
  await store.remove(file.storageKey).catch(() => undefined);
  return { id: file.id };
}

/** Lead conversion (E15-06): the lead's files move to the account it became. */
export async function moveLeadFiles(
  tx: Pick<TenantClient, "attachment">,
  leadId: string,
  accountId: string,
): Promise<number> {
  const { count } = await tx.attachment.updateMany({
    where: { leadId },
    data: { leadId: null, accountId },
  });
  return count;
}

/** The files on an account and its deals, for the data-protection export. */
export async function accountFiles(db: TenantClient, accountId: string) {
  return db.attachment.findMany({
    where: { OR: [{ accountId }, { opportunity: { accountId } }] },
    select: { id: true, name: true, size: true, mime: true, createdAt: true, opportunityId: true },
    orderBy: { createdAt: "asc" },
  });
}

/** Data-protection erase (E8-05): an account's files, and its deals' files, are deleted. */
export async function eraseAccountFiles(
  db: TenantClient,
  accountId: string,
  store: Pick<FileStore, "remove"> = fileStore,
): Promise<number> {
  const files = await db.attachment.findMany({
    where: { OR: [{ accountId }, { opportunity: { accountId } }] },
    select: { id: true, storageKey: true },
  });
  for (const f of files) await store.remove(f.storageKey);
  await db.attachment.deleteMany({ where: { id: { in: files.map((f) => f.id) } } });
  return files.length;
}
