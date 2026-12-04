// pricing module - writes (E15-03). ADMIN only; each: role check -> zod parse -> withAudit.

import "server-only";

import type { SessionUser } from "@/lib/auth";
import { withAudit } from "@/lib/audit";
import { AppError } from "@/lib/errors";
import { assertCan } from "@/lib/rbac";
import { getOrganisationLocale } from "@/lib/organisation";
import { tenantDb } from "@/lib/tenant-db";
import { parseInput } from "@/lib/validation";

import { pricingSchemasFor } from "./types";

async function productOf(user: SessionUser, code: string) {
  const product = await tenantDb(user.organisationId).product.findFirst({
    where: { code },
    select: { code: true, setupFee: true },
  });
  if (!product) throw new AppError("NOT_FOUND", "That product isn't available.");
  return product;
}

/** Adds the product's rule of this kind, or replaces it: one active rule per kind. */
export async function savePriceRule(user: SessionUser, code: string, raw: unknown) {
  assertCan(user, "admin.manage");
  const { currency } = await getOrganisationLocale(user.organisationId);
  const config = parseInput(pricingSchemasFor(currency).ruleConfigSchema, raw);
  const product = await productOf(user, code);
  const db = tenantDb(user.organisationId);
  if (config.kind === "BUNDLE") {
    if (config.withCodes.includes(product.code)) {
      throw new AppError("VALIDATION", "A product cannot be bundled with itself.", {
        withCodes: "A product cannot be bundled with itself.",
      });
    }
    const found = await db.product.count({ where: { code: { in: config.withCodes } } });
    if (found !== config.withCodes.length) {
      throw new AppError("VALIDATION", "Pick products from the catalogue.", {
        withCodes: "Pick products from the catalogue.",
      });
    }
  }
  const { kind, ...rest } = config;
  const settings = JSON.parse(JSON.stringify(rest)) as object;
  const before = await db.priceRule.findFirst({
    where: { productCode: product.code, kind },
    select: { id: true, kind: true, config: true, active: true },
  });
  if (before) {
    return withAudit(
      {
        actor: user,
        entity: "PriceRule",
        entityId: before.id,
        action: "UPDATE",
        before,
        after: (r: Record<string, unknown>) => r,
      },
      () =>
        db.priceRule.update({
          where: { id: before.id },
          data: { config: settings, active: true },
          select: { id: true, kind: true, config: true, active: true },
        }),
    );
  }
  return withAudit(
    {
      actor: user,
      entity: "PriceRule",
      entityId: (r: { id: string }) => r.id,
      action: "CREATE",
      after: (r: Record<string, unknown>) => r,
    },
    () =>
      db.priceRule.create({
        data: { productCode: product.code, kind, config: settings },
        select: { id: true, kind: true, config: true, active: true },
      }),
  );
}

export async function deletePriceRule(user: SessionUser, id: string) {
  assertCan(user, "admin.manage");
  const db = tenantDb(user.organisationId);
  const before = await db.priceRule.findFirst({
    where: { id },
    select: { id: true, productCode: true, kind: true, config: true, active: true },
  });
  if (!before) throw new AppError("NOT_FOUND", "That rule isn't available.");
  await withAudit(
    { actor: user, entity: "PriceRule", entityId: id, action: "DELETE", before },
    () => db.priceRule.delete({ where: { id } }),
  );
  return { id };
}

export async function setSetupFee(user: SessionUser, code: string, raw: unknown) {
  assertCan(user, "admin.manage");
  const { currency } = await getOrganisationLocale(user.organisationId);
  const { setupFee } = parseInput(pricingSchemasFor(currency).setupFeeSchema, raw);
  const before = await productOf(user, code);
  const db = tenantDb(user.organisationId);
  return withAudit(
    {
      actor: user,
      entity: "Product",
      entityId: code,
      action: "UPDATE",
      before: { setupFee: before.setupFee },
      after: { setupFee },
    },
    () =>
      db.product.update({
        where: { organisationId_code: { organisationId: user.organisationId, code } },
        data: { setupFee },
        select: { code: true, setupFee: true },
      }),
  );
}
