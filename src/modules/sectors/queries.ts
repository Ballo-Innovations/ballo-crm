// sectors module - each organisation's own list of sectors (E12-15).
//
// Read queries. Everything goes through the tenant client, so an organisation only ever sees
// and checks against its own sectors.

import "server-only";

import { AppError } from "@/lib/errors";
import { assertCan, type RbacUser } from "@/lib/rbac";
import { tenantDb, type TenantClient } from "@/lib/tenant-db";

import { sectorNames } from "./service";
import type { SectorKey, SectorOption, SectorSetting } from "./types";

/** The organisation's sectors in their order, archived ones included. */
export async function listSectorOptions(db: TenantClient): Promise<SectorOption[]> {
  return db.sectorOption.findMany({
    select: { key: true, name: true, archived: true },
    orderBy: [{ order: "asc" }, { key: "asc" }],
  });
}

/** The signed-in user's organisation's sectors, for pages, forms and filters. */
export async function getSectors(user: Pick<RbacUser, "organisationId">): Promise<SectorOption[]> {
  return listSectorOptions(tenantDb(user.organisationId));
}

/** The keys of the user's organisation's sectors, for reading list filters from a URL. */
export async function sectorKeys(user: Pick<RbacUser, "organisationId">): Promise<SectorKey[]> {
  return (await getSectors(user)).map((s) => s.key);
}

/** key -> name for the user's organisation, for labelling records on the server. */
export async function getSectorNames(
  user: Pick<RbacUser, "organisationId">,
): Promise<ReadonlyMap<SectorKey, string>> {
  return sectorNames(await getSectors(user));
}

/** What Settings, Sectors shows (ADMIN only): every sector with how many records use it. */
export async function getSectorSettings(user: RbacUser): Promise<SectorSetting[]> {
  assertCan(user, "admin.manage");
  return sectorSettings(tenantDb(user.organisationId));
}

export async function sectorSettings(db: TenantClient): Promise<SectorSetting[]> {
  const [options, accounts, leads, rules] = await Promise.all([
    listSectorOptions(db),
    db.account.groupBy({ by: ["sector"], _count: { _all: true } }),
    db.lead.groupBy({ by: ["sector"], _count: { _all: true } }),
    // Recommendation rules name sectors by key (E12-20); one they name cannot be deleted.
    db.recommendationRule.findMany({ select: { sectors: true } }),
  ]);
  const count = (rows: { sector: string | null; _count: { _all: number } }[], key: string) =>
    rows.find((r) => r.sector === key)?._count._all ?? 0;
  return options.map((o) => ({
    ...o,
    accounts: count(accounts, o.key),
    leads: count(leads, o.key),
    rules: rules.filter((r) => r.sectors.includes(o.key)).length,
  }));
}

/**
 * Checks that a record may be given this sector: the organisation has it and it is in use. A
 * record keeps an archived sector it already had (`current`). Throws a VALIDATION error on the
 * `field` otherwise, so the form shows it next to the picker.
 */
export async function assertSectorOffered(
  db: TenantClient,
  key: SectorKey,
  opts: { current?: SectorKey | null; field?: string } = {},
): Promise<void> {
  const option = await db.sectorOption.findFirst({
    where: { key },
    select: { archived: true },
  });
  if (option && (!option.archived || key === opts.current)) return;
  const message = option
    ? "That sector is archived. Pick one your organisation uses."
    : "Pick a sector from the list.";
  throw new AppError("VALIDATION", message, { [opts.field ?? "sector"]: message });
}
