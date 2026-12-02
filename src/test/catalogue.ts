import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { db } from "@/lib/db";

type Product = { code: string; name: string; category: string; listPrice: number };

/**
 * Makes sure the product catalogue is in the database. Integration tests run on a database
 * with no seed (CI), and anything that creates a subscription or reads a list price needs the
 * products to exist. The rows are the spec's catalogue (prisma/seed/products.json) and are
 * left in place afterwards: they are shared reference data, not a test's own records.
 */
export async function ensureCatalogue(): Promise<Product[]> {
  const path = fileURLToPath(new URL("../../prisma/seed/products.json", import.meta.url));
  const products = JSON.parse(readFileSync(path, "utf8")) as Product[];
  for (const p of products) {
    await db.product.upsert({ where: { code: p.code }, update: {}, create: p });
  }
  return products;
}
