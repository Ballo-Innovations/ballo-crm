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

import { catalogueOf, getLeadProfile } from "./queries";
import { draftLeadProfile, sameProfile, templateLeadProfile, unknownProducts } from "./service";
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
 * saved here; the admin confirms first. Never throws for a Brutus failure.
 */
export async function draftLeadProfileFor(
  user: SessionUser,
  description: string,
  deps: Partial<ExtractionDeps> = {},
): Promise<LeadProfileDraft> {
  assertCan(user, "admin.manage");
  const codes = (await catalogueOf(tenantDb(user.organisationId))).map((p) => p.code);
  const template = templateLeadProfile(codes);
  const found = await extractStructured(
    user.organisationId,
    {
      kind: LEAD_PROFILE_KIND,
      schema: leadProfileExtractionSchema,
      source: description,
      refId: user.organisationId,
    },
    deps,
  );
  if (!found) return { profile: template, source: "template" };
  const check = draftLeadProfile(template, found.values);
  if (!check.ok || sameProfile(check.profile, template)) {
    return { profile: template, source: "template" };
  }
  return { profile: check.profile, source: "ai" };
}
