// pipeline module - Leads, opportunities, stages, Kanban.
// Owner: Dev A | Epic: E1 (docs/04-delivery/03-tickets.csv)
//
// Read queries (Prisma). Apply row-level filters here: reps see own + team records.

import "server-only";

import type { Prisma } from "@prisma/client";

import { db } from "@/lib/db";
import { scopeFor, type RbacUser } from "@/lib/rbac";

import type { LeadListParams, LeadListResult, LeadRow } from "./types";

/**
 * Which leads a user may see (security doc: "View all accounts/opps", team only for reps).
 * Leads have a plain ownerId, so a rep's team is resolved to its member ids; reps also see the
 * unassigned pool so new leads can be picked up.
 */
export async function leadReadFilter(user: RbacUser): Promise<Prisma.LeadWhereInput> {
  const scope = scopeFor(user.role, "records.view");
  if (scope === "all") return {};
  if (scope === "none") return { id: { in: [] } };
  const members =
    scope === "team" && user.teamId
      ? (await db.user.findMany({ where: { teamId: user.teamId }, select: { id: true } })).map(
          (u) => u.id,
        )
      : [user.id];
  return { OR: [{ ownerId: { in: members } }, { ownerId: null }] };
}

const LEAD_FIELDS = {
  id: true,
  company: true,
  contactName: true,
  email: true,
  phone: true,
  sector: true,
  source: true,
  status: true,
  notes: true,
  ownerId: true,
  createdAt: true,
} as const;

async function withOwners<T extends { ownerId: string | null }>(rows: T[]) {
  const ids = [...new Set(rows.map((r) => r.ownerId).filter((id): id is string => !!id))];
  const names = new Map(
    (await db.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).map(
      (u) => [u.id, u.name],
    ),
  );
  return rows.map((r) => ({ ...r, owner: r.ownerId ? (names.get(r.ownerId) ?? null) : null }));
}

/** Every word must appear in the company, the contact name or the email. */
function searchFilter(q: string): Prisma.LeadWhereInput[] {
  return q
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => {
      const contains = { contains: word, mode: "insensitive" as const };
      return { OR: [{ company: contains }, { contactName: contains }, { email: contains }] };
    });
}

/** The leads list (E1-01): newest first, paged, scoped to what the user may see. */
export async function listLeads(user: RbacUser, p: LeadListParams): Promise<LeadListResult> {
  const scope = await leadReadFilter(user);
  const where: Prisma.LeadWhereInput = {
    AND: [
      scope,
      ...(p.status.length ? [{ status: { in: p.status } }] : []),
      ...(p.sector.length ? [{ sector: { in: p.sector } }] : []),
      ...searchFilter(p.q),
    ],
  };
  const [total, grandTotal] = await Promise.all([
    db.lead.count({ where }),
    db.lead.count({ where: scope }),
  ]);
  const pageCount = Math.max(1, Math.ceil(total / p.pageSize));
  const page = Math.min(p.page, pageCount);
  const rows = await db.lead.findMany({
    where,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    skip: (page - 1) * p.pageSize,
    take: p.pageSize,
    select: LEAD_FIELDS,
  });
  return { rows: await withOwners(rows), total, grandTotal, page, pageCount };
}

/** One lead for the drawer; null when it does not exist or is not visible. */
export async function getLead(user: RbacUser, id: string): Promise<LeadRow | null> {
  const lead = await db.lead.findFirst({
    where: { AND: [await leadReadFilter(user), { id }] },
    select: LEAD_FIELDS,
  });
  return lead ? (await withOwners([lead]))[0]! : null;
}
