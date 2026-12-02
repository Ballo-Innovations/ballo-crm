// pricing module - reads (E15-03). Every read goes through tenantDb for one organisation.

import "server-only";

import { AppError } from "@/lib/errors";
import { assertCan, type RbacUser } from "@/lib/rbac";
import { tenantDb, type TenantClient } from "@/lib/tenant-db";

import type { PricedProduct, RuleConfig } from "./service";
import { RULE_ORDER } from "./service";
import type { PriceRuleView } from "./types";

const asConfig = (kind: string, config: unknown): RuleConfig =>
  ({ ...(config as object), kind }) as RuleConfig;

/** Products with their active rules, ready for priceQuote. */
export async function loadPricedProducts(
  db: TenantClient,
  codes?: readonly string[],
): Promise<PricedProduct[]> {
  const products = await db.product.findMany({
    where: codes ? { code: { in: [...codes] } } : undefined,
    select: {
      code: true,
      name: true,
      listPrice: true,
      setupFee: true,
      priceRules: { where: { active: true }, select: { kind: true, config: true } },
    },
    orderBy: { name: "asc" },
  });
  return products.map((p) => ({
    code: p.code,
    name: p.name,
    listPrice: p.listPrice,
    setupFee: p.setupFee,
    rules: p.priceRules
      .map((r) => asConfig(r.kind, r.config))
      .sort((a, b) => RULE_ORDER.indexOf(a.kind) - RULE_ORDER.indexOf(b.kind)),
  }));
}

export type ProductPricing = {
  product: { code: string; name: string; listPrice: number; setupFee: number };
  rules: PriceRuleView[];
  catalogue: { code: string; name: string }[];
};

/** One product's price, setup fee and rules, for the settings editor (ADMIN). */
export async function getProductPricing(user: RbacUser, code: string): Promise<ProductPricing> {
  assertCan(user, "admin.manage");
  const db = tenantDb(user.organisationId);
  const product = await db.product.findFirst({
    where: { code },
    select: {
      code: true,
      name: true,
      listPrice: true,
      setupFee: true,
      priceRules: { select: { id: true, kind: true, config: true, active: true } },
    },
  });
  if (!product) throw new AppError("NOT_FOUND", "That product isn't available.");
  const catalogue = await db.product.findMany({
    select: { code: true, name: true },
    orderBy: { name: "asc" },
  });
  return {
    product: {
      code: product.code,
      name: product.name,
      listPrice: product.listPrice,
      setupFee: product.setupFee,
    },
    rules: product.priceRules
      .map((r) => ({
        id: r.id,
        productCode: product.code,
        config: asConfig(r.kind, r.config),
        active: r.active,
      }))
      .sort((a, b) => RULE_ORDER.indexOf(a.config.kind) - RULE_ORDER.indexOf(b.config.kind)),
    catalogue,
  };
}
