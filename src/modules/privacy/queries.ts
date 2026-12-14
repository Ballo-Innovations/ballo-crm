// privacy module - reads (E13-46). ADMIN only, inside the organisation (ADR-005).

import "server-only";

import type { SessionUser } from "@/lib/auth";
import { assertCan } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";
import { leadRetentionOf } from "@/lib/organisation";

import { dueLabel, requestState, sortRequests } from "./requests";
import { readRetention, retentionDays } from "./service";
import {
  RETENTION,
  type DataRequestRow,
  type DncRow,
  type RetentionKind,
  type RetentionSetting,
} from "./types";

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
  const org = { leadRetention: await leadRetentionOf(user.organisationId) };
  const chosen = readRetention(org.leadRetention);
  return (Object.keys(RETENTION) as RetentionKind[]).map((kind) => ({
    kind,
    ...RETENTION[kind],
    days: retentionDays(kind, chosen),
  }));
}

/**
 * The organisation's data protection requests (E21-22): open ones first, the most urgent on
 * top, then the closed ones. ADMIN only.
 */
export async function listDataRequests(
  user: SessionUser,
  now: Date = new Date(),
): Promise<DataRequestRow[]> {
  assertCan(user, "admin.manage");
  const rows = await tenantDb(user.organisationId).dataRequest.findMany({
    select: {
      id: true,
      kind: true,
      status: true,
      subject: true,
      receivedAt: true,
      dueAt: true,
      completedAt: true,
      outcome: true,
      account: { select: { id: true, name: true } },
    },
    orderBy: [{ receivedAt: "desc" }, { id: "asc" }],
    take: 500,
  });
  return sortRequests(rows).map((r) => ({
    ...r,
    state: requestState(r, now),
    due: r.status === "OPEN" ? dueLabel(r.dueAt, now) : "",
  }));
}
