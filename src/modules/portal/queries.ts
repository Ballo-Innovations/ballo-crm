// portal module - reads for staff (E21-17). The customer's own page is `openPortal`.

import "server-only";

import type { SessionUser } from "@/lib/auth";
import { accountReadFilter, assertCan, can, canEditRecord } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";

import { linkState } from "./service";
import type { PortalLinksView } from "./types";

const fullName = (c: { firstName: string; lastName: string }) =>
  `${c.firstName} ${c.lastName}`.trim();

/** An account's portal links, newest first, and the people a new one can be for. */
export async function listPortalLinks(
  user: SessionUser,
  accountId: string,
  now: Date = new Date(),
): Promise<PortalLinksView | null> {
  assertCan(user, "records.view");
  const client = tenantDb(user.organisationId);
  const account = await client.account.findFirst({
    where: { id: String(accountId), ...accountReadFilter(user) },
    select: {
      ownerId: true,
      contacts: {
        select: { id: true, firstName: true, lastName: true },
        orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
        take: 100,
      },
    },
  });
  if (!account) return null;
  const links = await client.portalLink.findMany({
    where: { accountId: String(accountId) },
    select: {
      id: true,
      expiresAt: true,
      revokedAt: true,
      lastSeenAt: true,
      createdAt: true,
      contact: { select: { id: true, firstName: true, lastName: true } },
    },
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    take: 20,
  });
  return {
    links: links.map((l) => ({
      id: l.id,
      contact: l.contact ? { id: l.contact.id, name: fullName(l.contact) } : null,
      state: linkState(l, now),
      expiresAt: l.expiresAt,
      lastSeenAt: l.lastSeenAt,
      createdAt: l.createdAt,
    })),
    contacts: account.contacts.map((c) => ({ id: c.id, name: fullName(c) })),
    canManage: can(user, "records.edit") && canEditRecord(user, account),
  };
}
