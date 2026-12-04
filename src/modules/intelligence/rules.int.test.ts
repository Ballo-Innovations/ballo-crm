import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import type { AppError } from "@/lib/errors";
import { saveSectors } from "@/modules/sectors/mutations";
import { getSectorSettings } from "@/modules/sectors/queries";
import { ensureCatalogue } from "@/test/catalogue";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { computeRecommendations } from "./mutations";
import { getSectorWhitespace, listRecommendations } from "./queries";
import { createRule, setRuleEnabled, updateRule } from "./rules/mutations";
import { countEnabledRules, getRuleSettings } from "./rules/queries";

// E12-20: each organisation's own recommendation rules, against a real database.
//   - stored per organisation, naming its own product codes and sector keys
//   - ADMIN lists, adds, edits and switches off a rule; every product and sector must exist
//   - probabilities and reasons shown come only from the organisation's own rules
//   - a sector a rule names cannot be deleted; isolation between organisations
const TAG = `rr${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;

/** A bakery: its own two products, one rule, and an account that buys bread. */
let bakery: TestOrg;
let bakeryAdmin: SessionUser;
let bakeryRep: SessionUser;
let breadBuyer = "";
/** The telecom catalogue with the default rules (what the migration gave existing organisations). */
let telco: TestOrg;
let telcoAdmin: SessionUser;
let coloAccount = "";

const cakeRule = {
  recommend: "CAKE",
  has: ["BREAD"],
  probability: 0.3,
  reason: "Bread buyers order cakes for events",
};

beforeAll(async () => {
  bakery = await createTestOrg(`${TAG}b`);
  telco = await createTestOrg(`${TAG}t`);
  bakeryAdmin = await bakery.user("admin", "ADMIN");
  bakeryRep = await bakery.user("rep", "REP");
  telcoAdmin = await telco.user("admin", "ADMIN");
  await bakery.db.product.createMany({
    data: [
      { code: "BREAD", name: "Daily bread supply", category: "Bakery", listPrice: 12_000_00 },
      { code: "CAKE", name: "Celebration cakes", category: "Bakery", listPrice: 8_000_00 },
    ],
  });
  const buyer = await bakery.db.account.create({
    data: { name: `${TAG} Hotel`, sector: "RETAIL", lifecycle: "ACTIVE", ownerId: bakeryAdmin.id },
  });
  breadBuyer = buyer.id;
  await bakery.db.subscription.create({
    data: { accountId: buyer.id, productCode: "BREAD", annualValue: 1, startDate: new Date() },
  });

  await ensureCatalogue(telco.db);
  const colo = await telco.db.account.create({
    data: { name: `${TAG} Colo`, sector: "MINING", lifecycle: "ACTIVE", ownerId: telcoAdmin.id },
  });
  coloAccount = colo.id;
  await telco.db.subscription.create({
    data: { accountId: colo.id, productCode: "COLO", annualValue: 1, startDate: new Date() },
  });
}, 120_000);

afterAll(async () => {
  await bakery?.remove();
  await telco?.remove();
}, 60_000);

describe("a new organisation starts with no rules", () => {
  it("and gets no recommendations, honestly, rather than the telecom ones", async () => {
    expect(await countEnabledRules(bakeryAdmin)).toBe(0);
    expect(await listRecommendations(bakeryAdmin, breadBuyer)).toEqual([]);
    expect((await getRuleSettings(bakeryAdmin)).rules).toEqual([]);
  });
});

describe("an admin adds, edits and switches off a rule", () => {
  let ruleId = "";

  it("is for admins only", async () => {
    expect((await caught(createRule(bakeryRep, cakeRule))).code).toBe("FORBIDDEN");
    await expect(getRuleSettings(bakeryRep)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("refuses a rule naming a product, category or sector the organisation does not have", async () => {
    const err = await caught(
      createRule(bakeryAdmin, {
        ...cakeRule,
        has: ["BREAD", "COLO"],
        hasCategory: "Connectivity",
        sectors: ["FARMING"],
        recommend: "DRAAS",
      }),
    );
    expect(err.code).toBe("VALIDATION");
    expect(Object.keys(err.fields ?? {}).sort()).toEqual([
      "has",
      "hasCategory",
      "recommend",
      "sectors",
    ]);
    expect(await bakery.db.recommendationRule.count()).toBe(0);
  });

  it("adds a rule, numbered 1, audited, and the account gets its recommendation", async () => {
    const rule = await createRule(bakeryAdmin, cakeRule);
    ruleId = rule.id;
    expect(rule).toMatchObject({ number: 1, recommend: "CAKE", enabled: true });
    const audit = await bakery.db.auditLog.findFirst({
      where: { entity: "RecommendationRule", entityId: rule.id, action: "CREATE" },
    });
    expect(audit).not.toBeNull();

    const cards = await listRecommendations(bakeryAdmin, breadBuyer);
    expect(cards).toHaveLength(1);
    expect(cards![0]).toMatchObject({
      productCode: "CAKE",
      probability: 0.3,
      reasons: ["Bread buyers order cakes for events"],
      estimatedValue: 8_000_00,
    });
    // The words around it pass the same checks (template here: no Brutus in tests).
    expect(cards![0]!.narrative).toBe(
      "Recommend Celebration cakes (30%): Bread buyers order cakes for events.",
    );
  });

  it("edits the rule: the new probability and reason are what is shown", async () => {
    await updateRule(bakeryAdmin, ruleId, { ...cakeRule, probability: 0.45, reason: "Events" });
    const cards = await listRecommendations(bakeryAdmin, breadBuyer);
    expect(cards![0]).toMatchObject({ probability: 0.45, reasons: ["Events"] });
    const audit = await bakery.db.auditLog.findFirst({
      where: { entity: "RecommendationRule", entityId: ruleId, action: "UPDATE" },
    });
    expect(audit?.before).toMatchObject({ probability: 0.3 });
  });

  it("switched off, the rule no longer recommends anything; on again, it does", async () => {
    await setRuleEnabled(bakeryAdmin, ruleId, false);
    expect(await listRecommendations(bakeryAdmin, breadBuyer)).toEqual([]);
    expect(await countEnabledRules(bakeryAdmin)).toBe(0);
    expect((await getRuleSettings(bakeryAdmin)).rules[0]).toMatchObject({ enabled: false });
    await setRuleEnabled(bakeryAdmin, ruleId, true);
    expect(await listRecommendations(bakeryAdmin, breadBuyer)).toHaveLength(1);
  });

  it("numbers a second rule 2", async () => {
    const second = await createRule(bakeryAdmin, {
      recommend: "BREAD",
      has: ["CAKE"],
      probability: 0.2,
      reason: "Cake buyers need bread",
    });
    expect(second.number).toBe(2);
  });

  it("lists the rules with what the form may offer: only the organisation's own", async () => {
    const view = await getRuleSettings(bakeryAdmin);
    expect(view.rules.map((r) => r.number)).toEqual([1, 2]);
    expect(view.rules.every((r) => r.problems.length === 0)).toBe(true);
    expect(view.choices.products.map((p) => p.code).sort()).toEqual(["BREAD", "CAKE"]);
    expect(view.choices.categories).toEqual(["Bakery"]);
  });

  it("flags a rule whose category no product has any more, and it stops firing", async () => {
    const byCategory = await createRule(bakeryAdmin, {
      recommend: "CAKE",
      has: [],
      hasCategory: "Bakery",
      probability: 0.5,
      reason: "Bakery buyers",
    });
    await bakery.db.product.updateMany({ data: { category: "Baked goods" } });
    const view = await getRuleSettings(bakeryAdmin);
    expect(view.rules.find((r) => r.id === byCategory.id)!.problems).toEqual([
      "No product is in the category Bakery any more.",
    ]);
    // The other rule still recommends CAKE at its own 0.45; this one adds nothing.
    expect((await listRecommendations(bakeryAdmin, breadBuyer))![0]).toMatchObject({
      probability: 0.45,
    });
    await setRuleEnabled(bakeryAdmin, byCategory.id, false);
    const err = await caught(setRuleEnabled(bakeryAdmin, byCategory.id, true));
    expect(err.code).toBe("VALIDATION");
    await bakery.db.product.updateMany({ data: { category: "Bakery" } });
  });
});

describe("a sector a rule names", () => {
  it("cannot be deleted while the rule names it; archiving keeps the rule working", async () => {
    await createRule(bakeryAdmin, {
      recommend: "CAKE",
      has: ["BREAD"],
      sectors: ["NGO"],
      probability: 0.6,
      reason: "Charities celebrate",
    });
    const sectors = await getSectorSettings(bakeryAdmin);
    expect(sectors.find((s) => s.key === "NGO")).toMatchObject({ rules: 1 });
    const withoutNgo = sectors
      .filter((s) => s.key !== "NGO")
      .map(({ key, name, archived }) => ({ key, name, archived }));
    const err = await caught(saveSectors(bakeryAdmin, withoutNgo));
    expect(err.code).toBe("CONFLICT");
    expect(err.message).toMatch(/recommendation rule/);
    const archived = sectors.map(({ key, name, archived }) => ({
      key,
      name,
      archived: key === "NGO" ? true : archived,
    }));
    await saveSectors(bakeryAdmin, archived);
    expect((await getRuleSettings(bakeryAdmin)).rules.every((r) => r.problems.length === 0)).toBe(
      true,
    );
  });
});

describe("the default set (what the migration gave existing organisations)", () => {
  it("recommends DRaaS to the colocation customer with the spec's reason", async () => {
    const computed = await computeRecommendations(telco.db, coloAccount);
    expect(computed!.results.find((r) => r.productCode === "DRAAS")).toMatchObject({
      probability: 0.55,
      ruleIds: [1],
      reasons: ["Colocation customers without disaster recovery"],
    });
    expect((await getRuleSettings(telcoAdmin)).rules.map((r) => r.number)).toEqual([
      1, 2, 3, 4, 5, 6,
    ]);
  });

  it("the whitespace matrix follows the organisation's rules: none recommended once rule 1 is off", async () => {
    const rule1 = (await getRuleSettings(telcoAdmin)).rules.find((r) => r.number === 1)!;
    const draas = async () =>
      (await getSectorWhitespace(telcoAdmin, "MINING")).rows[0]!.cells.find(
        (c) => c.code === "DRAAS",
      );
    expect(await draas()).toMatchObject({ state: "recommended", probability: 0.55 });
    await setRuleEnabled(telcoAdmin, rule1.id, false);
    expect(await draas()).toEqual({ code: "DRAAS", state: "none" });
    await setRuleEnabled(telcoAdmin, rule1.id, true);
  });
});

describe("isolation between organisations", () => {
  it("one organisation's rules never reach another's recommendations", async () => {
    // The telecom rules exist in the database, but the bakery never runs them.
    const cards = await listRecommendations(bakeryAdmin, breadBuyer);
    expect(cards!.every((c) => ["CAKE", "BREAD"].includes(c.productCode))).toBe(true);
    expect(cards!.flatMap((c) => c.reasons)).not.toContain(
      "Colocation customers without disaster recovery",
    );
  });

  it("an admin cannot edit or switch off another organisation's rule by its id", async () => {
    const theirs = await telco.db.recommendationRule.findFirstOrThrow({ where: { number: 2 } });
    expect((await caught(updateRule(bakeryAdmin, theirs.id, cakeRule))).code).toBe("NOT_FOUND");
    expect((await caught(setRuleEnabled(bakeryAdmin, theirs.id, false))).code).toBe("NOT_FOUND");
    const after = await db.recommendationRule.findUniqueOrThrow({ where: { id: theirs.id } });
    expect(after).toMatchObject({ enabled: true, recommend: "BACKUP", probability: 0.6 });
  });

  it("a rule naming another organisation's product code is refused", async () => {
    // DRAAS exists in the telecom organisation, not in the bakery.
    const err = await caught(createRule(bakeryAdmin, { ...cakeRule, recommend: "DRAAS" }));
    expect(err.fields?.recommend).toMatch(/DRAAS/);
  });
});
