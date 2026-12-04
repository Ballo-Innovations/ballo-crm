// intelligence module, rules - reads (E12-20). Everything goes through the tenant client, so an
// organisation only ever reads, runs and checks against its own rules and catalogue.

import "server-only";

import { assertCan, type RbacUser } from "@/lib/rbac";
import { tenantDb, type TenantClient } from "@/lib/tenant-db";
import { listSectorOptions } from "@/modules/sectors/queries";

import type { Rule } from "../recommender/types";
import { ruleProblems, toEngineRule } from "./service";
import type { RuleChoices, RuleReferences, RuleRow, RuleSetting } from "./types";

const RULE_FIELDS = {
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

/** Every rule of the organisation, by number, switched-off ones included. */
export async function listRuleRows(db: TenantClient): Promise<RuleRow[]> {
  return db.recommendationRule.findMany({ select: RULE_FIELDS, orderBy: { number: "asc" } });
}

/**
 * The rules the recommender runs for this organisation: its own enabled rules and nothing
 * else. An organisation with none gets no recommendations (and an honest empty state).
 */
export async function loadRules(db: TenantClient): Promise<Rule[]> {
  const rows = await db.recommendationRule.findMany({
    where: { enabled: true },
    select: RULE_FIELDS,
    orderBy: { number: "asc" },
  });
  return rows.map(toEngineRule);
}

/** The product codes, categories and sector keys the organisation has. */
export async function ruleReferences(db: TenantClient): Promise<RuleReferences> {
  const [products, sectors] = await Promise.all([
    db.product.findMany({ select: { code: true, category: true } }),
    db.sectorOption.findMany({ select: { key: true } }),
  ]);
  return {
    productCodes: new Set(products.map((p) => p.code)),
    categories: new Set(products.map((p) => p.category)),
    sectorKeys: new Set(sectors.map((s) => s.key)),
  };
}

/** What the rule form offers: the organisation's own products, categories and sectors. */
export async function ruleChoices(db: TenantClient): Promise<RuleChoices> {
  const [products, sectors] = await Promise.all([
    db.product.findMany({
      select: { code: true, name: true, category: true },
      orderBy: [{ name: "asc" }, { code: "asc" }],
    }),
    listSectorOptions(db),
  ]);
  return {
    products,
    categories: [...new Set(products.map((p) => p.category))].sort((a, b) => a.localeCompare(b)),
    sectors,
  };
}

export type RuleSettingsView = { rules: RuleSetting[]; choices: RuleChoices };

/** Settings, Recommendations (ADMIN only): every rule with its problems, and the form's choices. */
export async function getRuleSettings(user: RbacUser): Promise<RuleSettingsView> {
  assertCan(user, "admin.manage");
  return ruleSettings(tenantDb(user.organisationId));
}

export async function ruleSettings(db: TenantClient): Promise<RuleSettingsView> {
  const [rows, choices] = await Promise.all([listRuleRows(db), ruleChoices(db)]);
  const refs: RuleReferences = {
    productCodes: new Set(choices.products.map((p) => p.code)),
    categories: new Set(choices.categories),
    sectorKeys: new Set(choices.sectors.map((s) => s.key)),
  };
  return {
    rules: rows.map((r) => ({ ...r, problems: ruleProblems(r, refs) })),
    choices,
  };
}

/** How many rules are switched on, for the empty states of Account 360 and the whitespace. */
export async function countEnabledRules(user: Pick<RbacUser, "organisationId">): Promise<number> {
  return tenantDb(user.organisationId).recommendationRule.count({ where: { enabled: true } });
}
