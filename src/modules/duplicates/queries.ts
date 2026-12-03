// duplicates module - reads (E18-04): records as the rules see them, the pairs for the
// Duplicates view, and the matches for a record about to be created.

import "server-only";

import type { SessionUser } from "@/lib/auth";
import { accountReadFilter, assertCan } from "@/lib/rbac";
import { tenantDb, type TenantClient } from "@/lib/tenant-db";
import { listSectorOptions } from "@/modules/sectors/queries";
import { sectorName, sectorNames } from "@/modules/sectors/service";
import { leadReadFilter } from "@/modules/pipeline/queries";

import { findPairs, matchesFor } from "./service";
import type { DupRecord, DuplicateEntity, DuplicatesView, MatchRuleKey } from "./types";

/** Most records compared at once, newest first; and most pairs shown. */
export const SCAN_LIMIT = 5000;
export const PAIRS_SHOWN = 100;

/** The fields a merge chooses between, per record type, in order. */
export const MERGE_FIELDS: Record<DuplicateEntity, { key: string; label: string }[]> = {
  LEAD: [
    { key: "company", label: "Company" },
    { key: "contactName", label: "Contact" },
    { key: "email", label: "Email" },
    { key: "phone", label: "Phone" },
    { key: "sector", label: "Sector" },
    { key: "source", label: "Source" },
    { key: "notes", label: "Notes" },
    { key: "ownerId", label: "Owner" },
  ],
  CONTACT: [
    { key: "firstName", label: "First name" },
    { key: "lastName", label: "Last name" },
    { key: "title", label: "Title" },
    { key: "email", label: "Email" },
    { key: "phone", label: "Phone" },
  ],
  ACCOUNT: [
    { key: "name", label: "Name" },
    { key: "sector", label: "Sector" },
    { key: "tier", label: "Tier" },
    { key: "lifecycle", label: "Lifecycle" },
    { key: "employees", label: "Employees" },
    { key: "sites", label: "Sites" },
    { key: "website", label: "Website" },
    { key: "city", label: "City" },
    { key: "ownerId", label: "Owner" },
  ],
};

const text = (v: unknown): string | null =>
  v === null || v === undefined || v === "" ? null : String(v);

async function ownerNames(db: TenantClient, ids: (string | null)[]): Promise<Map<string, string>> {
  const wanted = [...new Set(ids.filter((x): x is string => !!x))];
  if (!wanted.length) return new Map();
  const rows = await db.membership.findMany({
    where: { userId: { in: wanted } },
    select: { userId: true, user: { select: { name: true } } },
  });
  return new Map(rows.map((r) => [r.userId, r.user.name]));
}

/** Records of one type as the rules see them; `ids` narrows to those records. */
export async function loadDupRecords(
  db: TenantClient,
  entity: DuplicateEntity,
  ids?: string[],
): Promise<DupRecord[]> {
  const where = ids ? { id: { in: ids } } : {};
  const take = ids ? undefined : SCAN_LIMIT;
  if (entity === "LEAD") {
    const rows = await db.lead.findMany({
      where: { ...where, ...(ids ? {} : { status: { not: "REJECTED" } }) },
      orderBy: { createdAt: "desc" },
      take,
      select: {
        id: true,
        company: true,
        contactName: true,
        email: true,
        phone: true,
        sector: true,
        source: true,
        notes: true,
        ownerId: true,
        status: true,
        createdAt: true,
      },
    });
    const owners = await ownerNames(
      db,
      rows.map((r) => r.ownerId),
    );
    const names = sectorNames(await listSectorOptions(db));
    return rows.map((r) => ({
      id: r.id,
      title: r.company,
      subtitle: [r.contactName, r.email, r.status.toLowerCase()].filter(Boolean).join(" · "),
      createdAt: r.createdAt,
      href: `/leads?open=${r.id}`,
      email: r.email,
      phone: r.phone,
      name: r.company,
      fields: {
        company: r.company,
        contactName: r.contactName,
        email: r.email,
        phone: r.phone,
        sector: r.sector ? sectorName(names, r.sector) : null,
        source: r.source,
        notes: r.notes,
        ownerId: r.ownerId ? (owners.get(r.ownerId) ?? "Someone else") : "Nobody (the pool)",
      },
    }));
  }
  if (entity === "CONTACT") {
    const rows = await db.contact.findMany({
      where,
      orderBy: { id: "desc" },
      take,
      select: {
        id: true,
        firstName: true,
        lastName: true,
        title: true,
        email: true,
        phone: true,
        accountId: true,
        account: { select: { name: true, createdAt: true } },
      },
    });
    return rows.map((r) => ({
      id: r.id,
      title: `${r.firstName} ${r.lastName}`.trim(),
      subtitle: [r.title, r.account.name, r.email].filter(Boolean).join(" · "),
      // Contacts carry no creation time; the account's stands in for the order shown.
      createdAt: r.account.createdAt,
      href: `/accounts?open=${r.accountId}`,
      email: r.email,
      phone: r.phone,
      fields: {
        firstName: r.firstName,
        lastName: r.lastName,
        title: r.title,
        email: r.email,
        phone: r.phone,
      },
    }));
  }
  const rows = await db.account.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take,
    select: {
      id: true,
      name: true,
      sector: true,
      tier: true,
      lifecycle: true,
      employees: true,
      sites: true,
      website: true,
      city: true,
      ownerId: true,
      createdAt: true,
    },
  });
  const owners = await ownerNames(
    db,
    rows.map((r) => r.ownerId),
  );
  const names = sectorNames(await listSectorOptions(db));
  return rows.map((r) => ({
    id: r.id,
    title: r.name,
    subtitle: [sectorName(names, r.sector), r.city, r.website].filter(Boolean).join(" · "),
    createdAt: r.createdAt,
    href: `/accounts?open=${r.id}`,
    name: r.name,
    website: r.website,
    fields: {
      name: r.name,
      sector: sectorName(names, r.sector),
      tier: text(r.tier),
      lifecycle: text(r.lifecycle),
      employees: text(r.employees),
      sites: text(r.sites),
      website: r.website,
      city: r.city,
      ownerId: owners.get(r.ownerId) ?? "Someone else",
    },
  }));
}

/** The Duplicates view in Settings: likely pairs of one record type, best match first. */
export async function listDuplicates(
  user: SessionUser,
  entity: DuplicateEntity,
): Promise<DuplicatesView> {
  assertCan(user, "admin.manage");
  const db = tenantDb(user.organisationId);
  const records = await loadDupRecords(db, entity);
  return {
    entity,
    pairs: findPairs(entity, records).slice(0, PAIRS_SHOWN),
    fieldLabels: MERGE_FIELDS[entity],
  };
}

export type DuplicateMatch = {
  id: string;
  href: string;
  title: string;
  subtitle: string;
  rules: MatchRuleKey[];
  score: number;
};

/**
 * Records that a lead or contact about to be created would duplicate (the warning before Save).
 * Only records the user can read are offered.
 */
export async function findDuplicateMatches(
  user: SessionUser,
  entity: "LEAD" | "CONTACT",
  input: {
    company?: string;
    email?: string;
    phone?: string;
    firstName?: string;
    lastName?: string;
  },
): Promise<DuplicateMatch[]> {
  assertCan(user, "records.view");
  const db = tenantDb(user.organisationId);
  const candidate: DupRecord = {
    id: "new",
    title: input.company ?? "",
    subtitle: "",
    createdAt: new Date(),
    email: input.email ?? null,
    phone: input.phone ?? null,
    name: entity === "LEAD" ? (input.company ?? null) : null,
    fields: {},
  };
  const records = await loadDupRecords(db, entity);
  const found = matchesFor(entity, candidate, records).slice(0, 20);
  const ids = found.map((m) => m.record.id);
  // Only what the user may read is named back to them.
  const visible = new Set(
    (entity === "LEAD"
      ? await db.lead.findMany({
          where: { AND: [await leadReadFilter(user), { id: { in: ids } }] },
          select: { id: true },
        })
      : await db.contact.findMany({
          where: { id: { in: ids }, account: accountReadFilter(user) },
          select: { id: true },
        })
    ).map((r) => r.id),
  );
  return found
    .filter((m) => visible.has(m.record.id))
    .slice(0, 5)
    .map(({ record, rules, score }) => ({
      id: record.id,
      href: record.href ?? "#",
      title: record.title,
      subtitle: record.subtitle,
      rules,
      score,
    }));
}
