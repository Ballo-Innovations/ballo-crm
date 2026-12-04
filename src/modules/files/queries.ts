// files module - reads (E15-06). Every read goes through tenantDb for one organisation.

import "server-only";

import type { SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { assertCan, can } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";
import { fileStore, type ObjectStore } from "@/modules/contracts/storage";

import { ON, openRecord, targetOf } from "./access";
import type { FileTarget } from "./service";
import type { FilesView } from "./types";

/** A record's files, newest first. */
export async function listFiles(user: SessionUser, target: FileTarget): Promise<FilesView> {
  assertCan(user, "records.view");
  const db = tenantDb(user.organisationId);
  const { canEdit } = await openRecord(db, user, target);
  const rows = await db.attachment.findMany({
    where: ON[target.type](target.id),
    select: {
      id: true,
      name: true,
      size: true,
      mime: true,
      uploadedById: true,
      createdAt: true,
    },
    orderBy: { createdAt: "desc" },
  });
  const people = [...new Set(rows.flatMap((r) => (r.uploadedById ? [r.uploadedById] : [])))];
  const names = people.length
    ? new Map(
        (
          await db.user.findMany({
            where: { id: { in: people } },
            select: { id: true, name: true },
          })
        ).map((u) => [u.id, u.name ?? "A member"]),
      )
    : new Map<string, string>();
  const editor = canEdit && can(user, "records.edit");
  return {
    canUpload: editor,
    files: rows.map((r) => ({
      id: r.id,
      name: r.name,
      size: r.size,
      mime: r.mime,
      uploadedBy: r.uploadedById ? (names.get(r.uploadedById) ?? "A former member") : null,
      createdAt: r.createdAt.toISOString(),
      canDelete: editor || (r.uploadedById === user.id && can(user, "records.edit")),
    })),
  };
}

/**
 * A file's bytes for the download route, only when the user can open the record it is on.
 * There is no public link: every download asks here.
 */
export async function readFile(
  user: SessionUser,
  id: string,
  store: Pick<ObjectStore, "get"> = fileStore,
): Promise<{ name: string; mime: string; body: Uint8Array }> {
  assertCan(user, "records.view");
  const db = tenantDb(user.organisationId);
  const file = await db.attachment.findUnique({
    where: { id: String(id) },
    select: {
      name: true,
      mime: true,
      storageKey: true,
      leadId: true,
      opportunityId: true,
      accountId: true,
    },
  });
  if (!file) throw new AppError("NOT_FOUND", "That file isn't available.");
  await openRecord(db, user, targetOf(file));
  return { name: file.name, mime: file.mime, body: await store.get(file.storageKey) };
}
