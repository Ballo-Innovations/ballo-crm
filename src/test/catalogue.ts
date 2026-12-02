import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import type { TenantDb } from "@/lib/tenant-db";

type Product = { code: string; name: string; category: string; listPrice: number };

/**
 * Puts the sample product catalogue into a test's organisation (`org.db`). Integration tests
 * run on a database with no seed (CI), and anything that creates a subscription or reads a list
 * price needs the products to exist. The rows are the sample catalogue
 * (prisma/seed/products.json); they go when the test removes its organisation.
 */
export async function ensureCatalogue(db: TenantDb): Promise<Product[]> {
  const path = fileURLToPath(new URL("../../prisma/seed/products.json", import.meta.url));
  const products = JSON.parse(readFileSync(path, "utf8")) as Product[];
  for (const p of products) {
    await db.product.upsert({
      where: { organisationId_code: { organisationId: db.organisationId, code: p.code } },
      update: {},
      create: p,
    });
  }
  return products;
}
