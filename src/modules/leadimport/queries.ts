// leadimport module - reads: the organisation's recent imports for Lead capture, Imports.

import "server-only";

import type { SessionUser } from "@/lib/auth";
import { assertCan } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";

import { importSummary } from "./service";
import { IMPORT_KINDS, type ImportKind, type RecentImport } from "./types";

export const RECENT_IMPORTS = 10;

const kindOf = (k: string): ImportKind =>
  (IMPORT_KINDS as readonly string[]).includes(k) ? (k as ImportKind) : "CSV";

/** The last ten files read in this organisation, newest first, with what happened to each. */
export async function listRecentImports(user: SessionUser | null): Promise<RecentImport[]> {
  const actor = assertCan(user, "records.view");
  const rows = await tenantDb(actor.organisationId).leadImport.findMany({
    orderBy: { createdAt: "desc" },
    take: RECENT_IMPORTS,
  });
  return rows.map((r) => ({
    id: r.id,
    fileName: r.fileName,
    kind: kindOf(r.kind),
    when: r.sentAt ?? r.createdAt,
    pending: !r.sentAt,
    summary: importSummary({
      sentAt: r.sentAt,
      peopleCount: Array.isArray(r.people) ? r.people.length : 0,
      suggested: r.suggested,
      merged: r.merged,
      duplicate: r.duplicate,
      existing: r.existing,
      skipped: r.skipped,
    }),
  }));
}
