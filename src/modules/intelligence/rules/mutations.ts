// intelligence module, rules - writes (E12-20). Each takes the signed-in user explicitly so it
// can be tested against a real database; `actions.ts` wraps them as server actions.
// Order per AGENTS.md: role check -> zod parse -> withAudit.

import "server-only";

import { Prisma } from "@prisma/client";
import { z } from "zod";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { assertCan } from "@/lib/rbac";
import { tenantDb, type TenantClient } from "@/lib/tenant-db";
import { parseInput } from "@/lib/validation";

import { listRuleRows, ruleReferences } from "./queries";
import { defaultRuleInputs, nextRuleNumber, ruleReferenceErrors } from "./service";
import { MAX_RULES, ruleInputSchema, type RuleInput, type RuleRow } from "./types";

const ruleIdSchema = z
  .string({ error: "That rule isn't available." })
  .trim()
  .regex(/^[\w-]{1,40}$/, "That rule isn't available.");

/** Refuses a rule naming a product, category or sector the organisation does not have. */
async function assertReferences(db: TenantClient, rule: RuleInput): Promise<void> {
  const errors = ruleReferenceErrors(rule, await ruleReferences(db));
  if (Object.keys(errors).length) {
    throw new AppError(
      "VALIDATION",
      "Pick only products, categories and sectors you have.",
      errors,
    );
  }
}

const toData = (r: RuleInput) => ({
  recommend: r.recommend,
  has: r.has,
  hasCategory: r.hasCategory,
  sectors: r.sectors,
  minSites: r.minSites,
  peerAdoptionAbove: r.peerAdoptionAbove,
  probability: r.probability,
  reason: r.reason,
  enabled: r.enabled,
});

/** What a write returns: the rule as Settings shows it. */
const SELECT = {
  id: true,
  number: true,
  recommend: true,
  has: true,
  hasCategory: true,
  sectors: true,
  minSites: true,
  peerAdoptionAbove: true,
  probability: true,
  reason: true,
  enabled: true,
} as const;

const conflict = () =>
  new AppError("CONFLICT", "Another rule was added at the same moment. Try again.");

/** Adds a rule (ADMIN only). It gets the next number; numbers are never reused. Audited. */
export async function createRule(user: SessionUser, raw: unknown): Promise<RuleRow> {
  assertCan(user, "admin.manage");
  const rule = parseInput(ruleInputSchema, raw);
  const db = tenantDb(user.organisationId);
  await assertReferences(db, rule);
  const existing = await listRuleRows(db);
  if (existing.length >= MAX_RULES) {
    throw new AppError(
      "VALIDATION",
      `Keep at most ${MAX_RULES} rules. Switch one off or edit it instead.`,
    );
  }
  const number = nextRuleNumber(existing.map((r) => r.number));
  try {
    return await withAudit<RuleRow>(
      {
        actor: user,
        entity: "RecommendationRule",
        entityId: (r) => r.id,
        action: "CREATE",
        after: (r: RuleRow) => r,
      },
      () =>
        db.recommendationRule.create({
          data: { number, ...toData(rule) },
          select: SELECT,
        }),
    );
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002")
      throw conflict();
    throw err;
  }
}

async function findRule(db: TenantClient, rawId: unknown): Promise<RuleRow> {
  const id = parseInput(ruleIdSchema, rawId);
  const rule = await db.recommendationRule.findFirst({
    where: { id },
    select: SELECT,
  });
  if (!rule) throw new AppError("NOT_FOUND", "That rule isn't available. Reload the page.");
  return rule;
}

/** Edits a rule (ADMIN only): everything but its number. Audited with before and after. */
export async function updateRule(
  user: SessionUser,
  rawId: unknown,
  raw: unknown,
): Promise<RuleRow> {
  assertCan(user, "admin.manage");
  const rule = parseInput(ruleInputSchema, raw);
  const db = tenantDb(user.organisationId);
  const before = await findRule(db, rawId);
  await assertReferences(db, rule);
  return withAudit<RuleRow>(
    {
      actor: user,
      entity: "RecommendationRule",
      entityId: before.id,
      action: "UPDATE",
      before,
      after: (r: RuleRow) => r,
    },
    () =>
      db.recommendationRule.update({
        where: { id: before.id },
        data: toData(rule),
        select: SELECT,
      }),
  );
}

/**
 * Switches a rule on or off (ADMIN only). Off, the recommender ignores it; it keeps its number
 * and settings. Switching on checks it still names only what the organisation has. Audited.
 */
export async function setRuleEnabled(
  user: SessionUser,
  rawId: unknown,
  rawEnabled: unknown,
): Promise<RuleRow> {
  assertCan(user, "admin.manage");
  const enabled = parseInput(z.boolean({ error: "Say whether the rule is on." }), rawEnabled);
  const db = tenantDb(user.organisationId);
  const before = await findRule(db, rawId);
  if (enabled) {
    const errors = ruleReferenceErrors(before, await ruleReferences(db));
    if (Object.keys(errors).length) {
      throw new AppError(
        "VALIDATION",
        "This rule names something you no longer have. Edit it before switching it on.",
        errors,
      );
    }
  }
  return withAudit<RuleRow>(
    {
      actor: user,
      entity: "RecommendationRule",
      entityId: before.id,
      action: "UPDATE",
      before: { enabled: before.enabled },
      after: { enabled },
    },
    () =>
      db.recommendationRule.update({
        where: { id: before.id },
        data: { enabled },
        select: SELECT,
      }),
  );
}

/**
 * Onboarding (ADMIN only): adds the rules the admin confirmed, once. An organisation that
 * already has rules keeps them as they are, so finishing onboarding twice changes nothing.
 * Every rule is checked against the catalogue just saved. Returns how many were added.
 */
export async function addConfirmedRules(user: SessionUser, raw: unknown): Promise<number> {
  assertCan(user, "admin.manage");
  const rules = parseInput(z.array(ruleInputSchema).max(MAX_RULES), raw);
  const db = tenantDb(user.organisationId);
  if (!rules.length || (await db.recommendationRule.count()) > 0) return 0;
  const refs = await ruleReferences(db);
  rules.forEach((rule, i) => {
    const errors = ruleReferenceErrors(rule, refs);
    const first = Object.values(errors)[0];
    if (first)
      throw new AppError("VALIDATION", `Recommendation rule ${i + 1}: ${first}`, {
        [`rules.${i}`]: first,
      });
  });
  await withAudit(
    {
      actor: user,
      entity: "RecommendationRule",
      entityId: user.organisationId,
      action: "CREATE",
      after: { rules: rules.map((r, i) => ({ number: i + 1, ...r })) },
    },
    () =>
      db.recommendationRule.createMany({
        data: rules.map((r, i) => ({ number: i + 1, ...toData(r) })),
      }),
  );
  return rules.length;
}

/**
 * The spec's default rules for an organisation, as far as its catalogue and sectors allow
 * (`defaultRuleInputs`). A rule number already present is left as it is. For test
 * organisations; the demo's come from the seed and existing organisations' from the migration.
 */
export async function writeDefaultRules(db: TenantClient): Promise<void> {
  const [products, sectors, existing] = await Promise.all([
    db.product.findMany({ select: { code: true, category: true } }),
    db.sectorOption.findMany({ select: { key: true } }),
    db.recommendationRule.findMany({ select: { number: true } }),
  ]);
  const taken = new Set(existing.map((r) => r.number));
  const rules = defaultRuleInputs(
    products,
    sectors.map((s) => s.key),
  ).filter((r) => !taken.has(r.number));
  if (!rules.length) return;
  await db.recommendationRule.createMany({
    data: rules.map((r) => ({ number: r.number, ...toData(r.input) })),
    skipDuplicates: true,
  });
}
