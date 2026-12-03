// lead-profile module - writes (E13-45). Each takes the signed-in user explicitly so it can be
// tested against a real database; `actions.ts` wraps them as server actions with the session
// user. Order per AGENTS.md: role check -> zod parse -> withAudit.

import "server-only";

import type { LeadProfile as LeadProfileRow } from "@prisma/client";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import type { ExtractionDeps } from "@/lib/extraction-client";
import { extractStructured } from "@/lib/llm";
import { assertCan } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";
import { parseInput } from "@/lib/validation";
import { listSectorOptions } from "@/modules/sectors/queries";

import { catalogueOf, getLeadProfile } from "./queries";
import {
  draftLeadProfile,
  resolveSectors,
  sameProfile,
  templateLeadProfile,
  unknownProducts,
} from "./service";
import {
  leadProfileExtractionSchema,
  leadProfileSchema,
  type LeadProfile,
  type LeadProfileDraft,
  type LeadProfileOrigin,
} from "./types";

/** The `extractStructured` kind of a drafted profile (its cache rows are `EXTRACT:lead-profile`). */
export const LEAD_PROFILE_KIND = "lead-profile";

/** The refusal for product codes the catalogue does not hold, on the products field. */
export function productsError(unknown: string[], field = "products"): AppError {
  const list = unknown.join(", ");
  return new AppError("VALIDATION", "Check the highlighted fields.", {
    [field]: `${list} ${unknown.length === 1 ? "is" : "are"} not in your product catalogue.`,
  });
}

const notASector = (values: string[]) =>
  `${values.join(", ")} ${values.length === 1 ? "is not one of" : "are not"} your sectors.`;

/**
 * Saves the organisation's lead profile (ADMIN only), held to `leadProfileSchema` and to its own
 * catalogue. Creates it the first time, then updates it. Audited, with the profile before and
 * after.
 */
export async function saveLeadProfile(
  user: SessionUser,
  raw: unknown,
  origin: LeadProfileOrigin = "MANUAL",
): Promise<LeadProfile> {
  assertCan(user, "admin.manage");
  const profile = parseInput(leadProfileSchema, raw);
  const db = tenantDb(user.organisationId);
  const unknown = unknownProducts(
    profile.products,
    (await catalogueOf(db)).map((p) => p.code),
  );
  if (unknown.length) throw productsError(unknown);
  // Sectors are the organisation's own (E12-15), named by key or, from onboarding, by name.
  const options = await listSectorOptions(db);
  const sectors = resolveSectors(profile.sectors, options);
  const excluded = resolveSectors(profile.excludedSectors, options);
  const badSectors: Record<string, string> = {};
  if (sectors.unknown.length) badSectors.sectors = notASector(sectors.unknown);
  if (excluded.unknown.length) badSectors.excludedSectors = notASector(excluded.unknown);
  if (Object.keys(badSectors).length) {
    throw new AppError("VALIDATION", "Check the highlighted fields.", badSectors);
  }
  profile.sectors = sectors.keys;
  profile.excludedSectors = excluded.keys;

  const existing = await db.leadProfile.findFirst();
  const data = { ...profile, origin, updatedById: user.id };
  const before = existing ? strip(existing) : undefined;
  await withAudit(
    {
      actor: user,
      entity: "LeadProfile",
      entityId: (row: { id: string }) => row.id,
      action: existing ? "UPDATE" : "CREATE",
      before,
      after: { ...profile, origin },
    },
    () =>
      existing
        ? db.leadProfile.update({ where: { id: existing.id }, data })
        : db.leadProfile.create({ data }),
  );
  return getLeadProfile(user.organisationId);
}

/** A saved row as the audit log shows it: the lists and the origin, no ids or dates. */
function strip(row: LeadProfileRow): Record<string, unknown> {
  return {
    products: row.products,
    sectors: row.sectors,
    sizeBands: row.sizeBands,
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
    origin: row.origin,
  };
}

/**
 * Onboarding (ADMIN only): Brutus drafts a lead profile from the business description. It only
 * reads: each value must be in the description (`extractStructured`), and the draft is held by
 * `acceptLeadProfile` to the schema a person's own entries must pass. When Brutus is off, the
 * plan has no AI, the call fails or the draft is refused, the template is returned. Nothing is
 * saved here; the admin confirms first. Sectors come back by name (the onboarding step offers
 * them by name; the save resolves them to keys). Never throws for a Brutus failure.
 */
export async function draftLeadProfileFor(
  user: SessionUser,
  description: string,
  deps: Partial<ExtractionDeps> = {},
): Promise<LeadProfileDraft> {
  assertCan(user, "admin.manage");
  const db = tenantDb(user.organisationId);
  const codes = (await catalogueOf(db)).map((p) => p.code);
  const options = (await listSectorOptions(db)).filter((o) => !o.archived);
  const template = templateLeadProfile(codes);
  const found = await extractStructured(
    user.organisationId,
    {
      kind: LEAD_PROFILE_KIND,
      schema: leadProfileExtractionSchema(options.map((o) => o.key)),
      source: description,
      refId: user.organisationId,
    },
    deps,
  );
  if (!found) return { profile: template, source: "template" };
  const check = draftLeadProfile(template, found.values, options);
  if (!check.ok || sameProfile(check.profile, template)) {
    return { profile: template, source: "template" };
  }
  // Named, not keyed: onboarding offers the sectors by name until they are saved.
  const nameOf = new Map(options.map((o) => [o.key, o.name]));
  const named = check.profile.sectors.map((key) => nameOf.get(key) ?? key);
  return { profile: { ...check.profile, sectors: named }, source: "ai" };
}
