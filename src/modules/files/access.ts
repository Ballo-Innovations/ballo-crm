// files module - who may see and change a record's files (E15-06). Downloads, uploads and
// deletes all ask here; the record must be visible to the user inside their organisation.

import "server-only";

import type { SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { accountReadFilter, canEditRecord, opportunityReadFilter } from "@/lib/rbac";
import type { TenantClient } from "@/lib/tenant-db";
import { leadReadFilter } from "@/modules/pipeline/queries";
import { canEditLead } from "@/modules/pipeline/service";

import type { FileTarget } from "./service";

/** The record, if the user can open it; canEdit says whether they may add or remove files. */
export async function openRecord(
  db: TenantClient,
  user: SessionUser,
  target: FileTarget,
): Promise<{ canEdit: boolean }> {
  const id = String(target.id);
  if (target.type === "lead") {
    const lead = await db.lead.findFirst({
      where: { AND: [await leadReadFilter(user), { id }] },
      select: { ownerId: true, status: true },
    });
    if (!lead) throw new AppError("NOT_FOUND", "That lead isn't available.");
    return { canEdit: canEditLead(user, lead) };
  }
  if (target.type === "opportunity") {
    const deal = await db.opportunity.findFirst({
      where: { AND: [opportunityReadFilter(user), { id }] },
      select: { ownerId: true },
    });
    if (!deal) throw new AppError("NOT_FOUND", "That deal isn't available.");
    return { canEdit: canEditRecord(user, deal) };
  }
  const account = await db.account.findFirst({
    where: { AND: [accountReadFilter(user), { id }] },
    select: { ownerId: true },
  });
  if (!account) throw new AppError("NOT_FOUND", "That account isn't available.");
  return { canEdit: canEditRecord(user, account) };
}

/** Which record a stored file belongs to. */
export function targetOf(f: {
  leadId: string | null;
  opportunityId: string | null;
  accountId: string | null;
}): FileTarget {
  if (f.leadId) return { type: "lead", id: f.leadId };
  if (f.opportunityId) return { type: "opportunity", id: f.opportunityId };
  return { type: "account", id: f.accountId ?? "" };
}

export const ON = {
  lead: (id: string) => ({ leadId: id }),
  opportunity: (id: string) => ({ opportunityId: id }),
  account: (id: string) => ({ accountId: id }),
} as const;
