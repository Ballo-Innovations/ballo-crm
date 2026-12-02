import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";

import { createProduct, updateProduct } from "./mutations";
import { listProducts } from "./queries";

// The product catalogue in Settings (first-run audit), against a real database.
const TAG = `P${Date.now().toString(36).toUpperCase().slice(-6)}`;
const userIds: string[] = [];
let admin: SessionUser;
let manager: SessionUser;

async function caught(p: Promise<unknown>): Promise<AppError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof AppError) return e;
    throw e;
  }
  throw new Error("expected an AppError");
}

beforeAll(async () => {
  const mk = async (s: string, role: SessionUser["role"]) => {
    const u = await db.user.create({
      data: { email: `${TAG.toLowerCase()}-${s}@test.local`, name: s, password: "x", role },
    });
    userIds.push(u.id);
    return { id: u.id, email: u.email, name: u.name, role: u.role, teamId: null };
  };
  admin = await mk("admin", "ADMIN");
  manager = await mk("mgr", "MANAGER");
});

afterAll(async () => {
  await db.auditLog.deleteMany({ where: { actorId: { in: userIds } } });
  await db.product.deleteMany({ where: { code: { startsWith: TAG } } });
  await db.user.deleteMany({ where: { id: { in: userIds } } });
});

const input = (over: Record<string, string> = {}) => ({
  code: `${TAG}V`,
  name: "Business Voice",
  category: "Connectivity",
  listPrice: "48000",
  ...over,
});

describe("products", () => {
  it("lets an admin add a product, listed with the rest, and audits it", async () => {
    const p = await createProduct(admin, input());
    expect(p).toEqual({
      code: `${TAG}V`,
      name: "Business Voice",
      category: "Connectivity",
      listPrice: 4_800_000,
    });
    expect((await listProducts(admin)).some((r) => r.code === `${TAG}V`)).toBe(true);
    const audit = await db.auditLog.findFirst({
      where: { entity: "Product", entityId: `${TAG}V`, action: "CREATE" },
    });
    expect(audit?.actorId).toBe(admin.id);
  });

  it("refuses a code that is already used", async () => {
    const err = await caught(createProduct(admin, input({ name: "Another" })));
    expect(err.code).toBe("VALIDATION");
    expect(err.fields?.code).toBeTruthy();
  });

  it("edits the name, category and price but never the code", async () => {
    const p = await updateProduct(
      admin,
      `${TAG}V`,
      input({ code: "SOMETHINGELSE", name: "SIP Voice", listPrice: "50000" }),
    );
    expect(p).toEqual({
      code: `${TAG}V`,
      name: "SIP Voice",
      category: "Connectivity",
      listPrice: 5_000_000,
    });
    expect((await caught(updateProduct(admin, `${TAG}NOPE`, input()))).code).toBe("NOT_FOUND");
  });

  it("is for admins only", async () => {
    expect((await caught(createProduct(manager, input({ code: `${TAG}M` })))).code).toBe(
      "FORBIDDEN",
    );
    expect((await caught(listProducts(manager))).code).toBe("FORBIDDEN");
  });
});
