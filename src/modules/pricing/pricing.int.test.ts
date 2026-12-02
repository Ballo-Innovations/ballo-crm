import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import type { AppError } from "@/lib/errors";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { deletePriceRule, savePriceRule, setSetupFee } from "./mutations";
import { getProductPricing, loadPricedProducts } from "./queries";
import { priceQuote } from "./service";

// E15-03 against a real database: the settings actions, what quotes read back, and isolation.
const TAG = `pr${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
let org: TestOrg;
let other: TestOrg;
let admin: SessionUser;
let manager: SessionUser;
let outsider: SessionUser;

const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;

beforeAll(async () => {
  org = await createTestOrg(TAG);
  other = await createTestOrg(`${TAG}x`);
  admin = await org.user("adm", "ADMIN");
  manager = await org.user("mgr", "MANAGER");
  outsider = await other.user("adm", "ADMIN");
  for (const [code, name, listPrice] of [
    ["FIBRE", "Fibre", 12_000_000],
    ["VOICE", "Voice", 1_800_000],
  ] as const) {
    await org.db.product.create({ data: { code, name, category: "Connectivity", listPrice } });
  }
  await other.db.product.create({
    data: { code: "FIBRE", name: "Their fibre", category: "Connectivity", listPrice: 1 },
  });
});

afterAll(async () => {
  await org.remove();
  await other.remove();
});

describe("editing pricing", () => {
  it("adds each kind of rule and a setup fee, audited, and quotes price with them", async () => {
    await savePriceRule(admin, "FIBRE", {
      kind: "TIER",
      tiers: [
        { minQty: "1", unitPrice: "120000" },
        { minQty: "5", unitPrice: "108000" },
        { minQty: "10", unitPrice: "96000" },
      ],
    });
    await savePriceRule(admin, "FIBRE", {
      kind: "TERM",
      steps: [
        { minMonths: "24", bps: "5" },
        { minMonths: "36", bps: "10" },
      ],
    });
    await savePriceRule(admin, "FIBRE", { kind: "VOLUME", minTotal: "1000000", bps: "3" });
    await savePriceRule(admin, "FIBRE", { kind: "BUNDLE", withCodes: ["VOICE"], bps: "5" });
    await setSetupFee(admin, "FIBRE", { setupFee: "5000" });

    const view = await getProductPricing(admin, "FIBRE");
    expect(view.product.setupFee).toBe(500_000);
    expect(view.rules.map((r) => r.config.kind)).toEqual(["TIER", "TERM", "VOLUME", "BUNDLE"]);

    // The spec's example 3 and 4, priced from what was stored.
    const products = await loadPricedProducts(org.db);
    const three = priceQuote(products, [{ productCode: "FIBRE", quantity: 10, termMonths: 36 }]);
    expect(three.total).toBe(251_924_000);
    const four = priceQuote(products, [
      { productCode: "FIBRE", quantity: 1, termMonths: 12 },
      { productCode: "VOICE", quantity: 1, termMonths: 12 },
    ]);
    expect(four.total).toBe(13_700_000);

    const audit = await org.db.auditLog.findMany({ where: { entity: "PriceRule" } });
    expect(audit.filter((a) => a.action === "CREATE")).toHaveLength(4);
    expect(await org.db.auditLog.count({ where: { entity: "Product", entityId: "FIBRE" } })).toBe(
      1,
    );
  });

  it("keeps one rule per kind: saving again replaces it", async () => {
    await savePriceRule(admin, "FIBRE", { kind: "VOLUME", minTotal: "500000", bps: "4" });
    const rules = await org.db.priceRule.findMany({
      where: { productCode: "FIBRE", kind: "VOLUME" },
    });
    expect(rules).toHaveLength(1);
    expect(rules[0]!.config).toEqual({ minTotal: 50_000_000, bps: 400 });
  });

  it("refuses overlapping tiers, a bundle with itself or an unknown product, saving nothing", async () => {
    const before = await org.db.priceRule.count();
    const overlap = await caught(
      savePriceRule(admin, "VOICE", {
        kind: "TIER",
        tiers: [
          { minQty: "2", unitPrice: "1" },
          { minQty: "2", unitPrice: "1" },
        ],
      }),
    );
    expect(overlap.fields?.["tiers.1.minQty"]).toBe("Two tiers start at the same quantity.");
    expect(
      (
        await caught(
          savePriceRule(admin, "VOICE", { kind: "BUNDLE", withCodes: ["VOICE"], bps: "5" }),
        )
      ).fields?.withCodes,
    ).toBe("A product cannot be bundled with itself.");
    expect(
      (
        await caught(
          savePriceRule(admin, "VOICE", { kind: "BUNDLE", withCodes: ["NOPE"], bps: "5" }),
        )
      ).fields?.withCodes,
    ).toBe("Pick products from the catalogue.");
    expect((await caught(setSetupFee(admin, "VOICE", { setupFee: "-1" }))).fields?.setupFee).toBe(
      "A price cannot be negative.",
    );
    expect(await org.db.priceRule.count()).toBe(before);
  });

  it("removes a rule, audited", async () => {
    const rule = await org.db.priceRule.findFirstOrThrow({
      where: { productCode: "FIBRE", kind: "BUNDLE" },
    });
    await deletePriceRule(admin, rule.id);
    expect(await org.db.priceRule.count({ where: { id: rule.id } })).toBe(0);
    expect(await org.db.auditLog.count({ where: { entityId: rule.id, action: "DELETE" } })).toBe(1);
  });

  it("is for admins only", async () => {
    const input = { kind: "VOLUME", minTotal: "1", bps: "1" };
    expect((await caught(savePriceRule(manager, "FIBRE", input))).code).toBe("FORBIDDEN");
    expect((await caught(setSetupFee(manager, "FIBRE", { setupFee: "1" }))).code).toBe("FORBIDDEN");
    expect((await caught(getProductPricing(manager, "FIBRE"))).code).toBe("FORBIDDEN");
  });
});

describe("pricing across organisations", () => {
  it("cannot read, change or remove another organisation's rules, even for the same code", async () => {
    const theirs = await getProductPricing(outsider, "FIBRE");
    expect(theirs.product.name).toBe("Their fibre");
    expect(theirs.rules).toEqual([]);
    const mine = await org.db.priceRule.findFirstOrThrow({ where: { productCode: "FIBRE" } });
    expect((await caught(deletePriceRule(outsider, mine.id))).code).toBe("NOT_FOUND");
    await savePriceRule(outsider, "FIBRE", { kind: "VOLUME", minTotal: "1", bps: "50" });
    const ours = await org.db.priceRule.findFirstOrThrow({
      where: { productCode: "FIBRE", kind: "VOLUME" },
    });
    expect(ours.config).toEqual({ minTotal: 50_000_000, bps: 400 });
    expect((await loadPricedProducts(other.db))[0]!.rules).toEqual([
      { kind: "VOLUME", minTotal: 100, bps: 5000 },
    ]);
  });
});
