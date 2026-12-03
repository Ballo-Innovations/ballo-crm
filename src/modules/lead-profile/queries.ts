// lead-profile module - reads (E13-45). Every read goes through tenantDb for one organisation
// (ADR-005): a source never sees another organisation's profile.

import "server-only";

import type { SessionUser } from "@/lib/auth";
import { assertCan } from "@/lib/rbac";
import { tenantDb, type TenantClient } from "@/lib/tenant-db";
import { listSectorOptions } from "@/modules/sectors/queries";

import { profileReady, templateLeadProfile } from "./service";
import {
  LEAD_PROFILE_ORIGINS,
  SIZE_BANDS,
  type LeadProfile,
  type LeadProfileOrigin,
  type LeadProfileView,
  type SizeBand,
} from "./types";

const isOrigin = (v: string): v is LeadProfileOrigin =>
  (LEAD_PROFILE_ORIGINS as readonly string[]).includes(v);
const isBand = (v: string): v is SizeBand => (SIZE_BANDS as readonly string[]).includes(v);

/** The organisation's product codes, in catalogue order. */
export async function catalogueOf(db: TenantClient): Promise<{ code: string; name: string }[]> {
  return db.product.findMany({
    select: { code: true, name: true },
    orderBy: [{ category: "asc" }, { name: "asc" }],
  });
}

/**
 * The organisation's lead profile: the one read every source, enricher and the fit score use
 * (lead engine spec). When nothing is saved yet it is the organisation's own template, built
 * from its own catalogue (`saved: false`), never another organisation's profile or a code
 * constant that would search for something it does not sell.
 */
export async function getLeadProfile(organisationId: string): Promise<LeadProfile> {
  const db = tenantDb(organisationId);
  const row = await db.leadProfile.findFirst();
  if (!row) {
    const codes = (await catalogueOf(db)).map((p) => p.code);
    return { ...templateLeadProfile(codes), origin: "TEMPLATE", saved: false, updatedAt: null };
  }
  return {
    products: row.products,
    sectors: row.sectors,
    sizeBands: row.sizeBands.filter(isBand),
    excludedSectors: row.excludedSectors,
    buyerRoles: row.buyerRoles,
    countries: row.countries,
    regions: row.regions,
    towns: row.towns,
    signals: row.signals,
    searchPhrases: row.searchPhrases,
    keywords: row.keywords,
    competitors: row.competitors,
    partners: row.partners,
    exampleCustomers: row.exampleCustomers,
    origin: isOrigin(row.origin) ? row.origin : "MANUAL",
    saved: true,
    updatedAt: row.updatedAt,
  };
}

/** Settings, Lead profile (ADMIN only): the profile, the catalogue to pick from, and readiness. */
export async function getLeadProfileView(user: SessionUser): Promise<LeadProfileView> {
  assertCan(user, "admin.manage");
  const db = tenantDb(user.organisationId);
  const [profile, catalogue, sectors] = await Promise.all([
    getLeadProfile(user.organisationId),
    catalogueOf(db),
    listSectorOptions(db),
  ]);
  const named = new Set([...profile.sectors, ...profile.excludedSectors]);
  const sectorOptions = sectors
    .filter((s) => !s.archived || named.has(s.key))
    .map(({ key, name }) => ({ key, name }));
  return { profile, catalogue, sectorOptions, ready: profileReady(profile) };
}
