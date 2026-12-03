import "server-only";

import type { CaseSeverity, CaseStatus } from "@prisma/client";

import { accountReadFilter, assertCan, can, type RbacUser } from "@/lib/rbac";
import { tenantDb, type TenantClient } from "@/lib/tenant-db";

import { caseHold, openBySeverity } from "./service";
import type { CaseHold, CaseRow, CasesView, SeverityCount } from "./types";

const ROW = {
  id: true,
  subject: true,
  body: true,
  severity: true,
  status: true,
  openedAt: true,
  resolvedAt: true,
  contactId: true,
  ownerId: true,
  source: true,
  contact: { select: { firstName: true, lastName: true } },
} as const;

/** The account when the user may see it, or null. */
export async function visibleAccount(user: RbacUser, accountId: string) {
  return tenantDb(user.organisationId).account.findFirst({
    where: { AND: [accountReadFilter(user), { id: accountId }] },
    select: { id: true, name: true, ownerId: true },
  });
}

/** People who may own a case: the organisation's active members. */
export async function caseOwners(db: TenantClient) {
  const members = await db.membership.findMany({
    where: { active: true },
    select: { user: { select: { id: true, name: true } } },
  });
  return members.map((m) => m.user).sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * The Cases tab (E19-05): the account's cases, open ones first (most severe, then oldest), then
 * resolved ones, newest first. Null when the account is not visible.
 */
export async function listCases(user: RbacUser, accountId: string): Promise<CasesView | null> {
  assertCan(user, "records.view");
  const db = tenantDb(user.organisationId);
  if (!(await visibleAccount(user, accountId))) return null;
  const [cases, contacts, owners] = await Promise.all([
    db.supportCase.findMany({ where: { accountId }, select: ROW }),
    db.contact.findMany({
      where: { accountId },
      select: { id: true, firstName: true, lastName: true },
      orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
    }),
    caseOwners(db),
  ]);
  const ownerName = new Map(owners.map((o) => [o.id, o.name]));
  const rank: Record<CaseSeverity, number> = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };
  const resolved = (s: CaseStatus) => s === "RESOLVED";
  const rows: CaseRow[] = cases
    .sort((a, b) =>
      resolved(a.status) !== resolved(b.status)
        ? resolved(a.status)
          ? 1
          : -1
        : resolved(a.status)
          ? b.openedAt.getTime() - a.openedAt.getTime()
          : rank[a.severity] - rank[b.severity] || a.openedAt.getTime() - b.openedAt.getTime(),
    )
    .map(({ contact, ...c }) => ({
      ...c,
      openedAt: c.openedAt.toISOString(),
      resolvedAt: c.resolvedAt?.toISOString() ?? null,
      contactName: contact ? `${contact.firstName} ${contact.lastName}`.trim() : null,
      ownerName: c.ownerId ? (ownerName.get(c.ownerId) ?? null) : null,
    }));
  return {
    rows,
    canEdit: can(user, "records.edit"),
    contacts: contacts.map((c) => ({ id: c.id, name: `${c.firstName} ${c.lastName}`.trim() })),
    owners,
  };
}

/** Open cases by severity on one account (the drawer header). */
export async function openCaseCounts(
  db: TenantClient,
  accountId: string,
): Promise<SeverityCount[]> {
  const open = await db.supportCase.findMany({
    where: { accountId, status: { not: "RESOLVED" } },
    select: { severity: true, status: true },
  });
  return openBySeverity(open);
}

/** Whether upsell on the account waits for an open High or Critical case (recommendation cards). */
export async function accountCaseHold(
  db: TenantClient,
  accountId: string,
): Promise<CaseHold | null> {
  const open = await db.supportCase.findMany({
    where: { accountId, status: { not: "RESOLVED" }, severity: { in: ["HIGH", "CRITICAL"] } },
    select: { id: true, subject: true, severity: true, status: true, openedAt: true },
  });
  return caseHold(open);
}

/** Open cases on each of these accounts (renewals within 90 days). */
export async function openCasesByAccount(
  db: TenantClient,
  accountIds: readonly string[],
): Promise<Map<string, { id: string; subject: string; severity: CaseSeverity }[]>> {
  const out = new Map<string, { id: string; subject: string; severity: CaseSeverity }[]>();
  if (!accountIds.length) return out;
  const open = await db.supportCase.findMany({
    where: { accountId: { in: [...accountIds] }, status: { not: "RESOLVED" } },
    select: { id: true, subject: true, severity: true, accountId: true },
    orderBy: { openedAt: "asc" },
  });
  for (const { accountId, ...c } of open) out.set(accountId, [...(out.get(accountId) ?? []), c]);
  return out;
}
