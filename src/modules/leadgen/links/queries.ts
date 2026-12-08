// leadgen module - intake link reads (E13-19, E13-20): the partner list with referrals and
// conversions per partner, and the partner names for the /leads filter. Only inside the
// organisation (ADR-005).

import "server-only";

import type { IntakeLinkKind } from "@prisma/client";

import type { SessionUser } from "@/lib/auth";
import { assertRole } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";

import { LINK_MANAGERS } from "./mutations";
import { LINK_SOURCE, linkState, partnerCounts, type LinkState } from "./service";

export type IntakeLinkRow = {
  id: string;
  kind: IntakeLinkKind;
  label: string;
  ownerName: string | null;
  active: boolean;
  expiresAt: Date | null;
  state: LinkState;
  createdAt: Date;
  /** Leads this link's partner or event brought in. */
  leads: number;
  /** Of those, the ones converted to a deal. */
  conversions: number;
};

/** The organisation's links of the given kinds, newest first, with what each brought in. */
export async function listIntakeLinks(
  user: SessionUser,
  kinds: readonly IntakeLinkKind[],
  now: Date = new Date(),
): Promise<IntakeLinkRow[]> {
  assertRole(user, LINK_MANAGERS);
  const db = tenantDb(user.organisationId);
  const links = await db.intakeLink.findMany({
    where: { kind: { in: [...kinds] } },
    select: {
      id: true,
      kind: true,
      label: true,
      ownerId: true,
      active: true,
      expiresAt: true,
      createdAt: true,
    },
    orderBy: { createdAt: "desc" },
  });
  if (!links.length) return [];
  const sourceKeys = [...new Set(links.map((l) => LINK_SOURCE[l.kind].sourceKey))];
  const ownerIds = [...new Set(links.flatMap((l) => (l.ownerId ? [l.ownerId] : [])))];
  const [grouped, owners] = await Promise.all([
    db.lead.groupBy({
      by: ["sourceKey", "campaign", "status"],
      where: { sourceKey: { in: sourceKeys }, campaign: { in: links.map((l) => l.label) } },
      _count: { _all: true },
    }),
    ownerIds.length
      ? db.user.findMany({ where: { id: { in: ownerIds } }, select: { id: true, name: true } })
      : [],
  ]);
  const bySource = new Map<string, ReturnType<typeof partnerCounts>>();
  for (const key of sourceKeys) {
    bySource.set(
      key,
      partnerCounts(
        grouped
          .filter((g) => g.sourceKey === key)
          .map((g) => ({ campaign: g.campaign, status: g.status, count: g._count._all })),
      ),
    );
  }
  const ownerName = new Map(owners.map((o) => [o.id, o.name]));
  return links.map((l) => {
    const counts = bySource.get(LINK_SOURCE[l.kind].sourceKey)?.get(l.label);
    return {
      id: l.id,
      kind: l.kind,
      label: l.label,
      ownerName: l.ownerId ? (ownerName.get(l.ownerId) ?? null) : null,
      active: l.active,
      expiresAt: l.expiresAt,
      state: linkState(l, now),
      createdAt: l.createdAt,
      leads: counts?.referrals ?? 0,
      conversions: counts?.conversions ?? 0,
    };
  });
}

/** The partner names for the /leads filter: every referral link's label, A to Z. */
export async function listPartnerNames(user: SessionUser): Promise<string[]> {
  const db = tenantDb(user.organisationId);
  const links = await db.intakeLink.findMany({
    where: { kind: "PARTNER" },
    select: { label: true },
    orderBy: { label: "asc" },
  });
  return [...new Set(links.map((l) => l.label))];
}
