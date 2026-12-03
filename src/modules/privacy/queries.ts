// privacy module - reads (E13-46). ADMIN only, inside the organisation (ADR-005).

import "server-only";

import type { SessionUser } from "@/lib/auth";
import { db as platformDb } from "@/lib/db";
import { assertCan } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";

import { readRetention, retentionDays } from "./service";
import { RETENTION, type DncRow, type RetentionKind, type RetentionSetting } from "./types";

/** The organisation's do-not-contact list, newest first. */
export async function listDoNotContact(user: SessionUser): Promise<DncRow[]> {
  assertCan(user, "admin.manage");
  return tenantDb(user.organisationId).doNotContact.findMany({
    select: { id: true, kind: true, value: true, reason: true, origin: true, createdAt: true },
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    take: 5000,
  });
}

/** Each retention kind with the organisation's period and its limits. */
export async function getRetention(user: SessionUser): Promise<RetentionSetting[]> {
  assertCan(user, "admin.manage");
  const org = await platformDb.organisation.findUniqueOrThrow({
    where: { id: user.organisationId },
    select: { leadRetention: true },
  });
  const chosen = readRetention(org.leadRetention);
  return (Object.keys(RETENTION) as RetentionKind[]).map((kind) => ({
    kind,
    ...RETENTION[kind],
    days: retentionDays(kind, chosen),
  }));
}
