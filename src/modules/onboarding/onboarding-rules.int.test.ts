import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import type { AppError } from "@/lib/errors";
import type { Transport } from "@/lib/narrative-client";
import { listRecommendations } from "@/modules/intelligence/queries";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { completeOnboarding, draftSetup } from "./mutations";
import { templateSetup } from "./service";

// E12-20: a new organisation starts with recommendation rules that fit its catalogue, drafted
// by Brutus and confirmed by the admin, or with none. Brutus is a fake transport.
const TAG = `obr${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const env = { url: "https://brutus.test", apiKey: "test-key" };
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;
const industry = "We bake bread and celebration cakes for hotels and shops in Lusaka.";

const reply = JSON.stringify({
  stages: [
    { stage: "QUALIFY", name: "Enquiry", probability: 15 },
    { stage: "PROPOSE", name: "Quote", probability: 50 },
  ],
  products: [
    { code: "BREAD", name: "Daily bread supply", category: "Bakery", pricePerYear: 12000 },
    { code: "CAKE", name: "Celebration cakes", category: "Bakery", pricePerYear: 8000 },
  ],
  rules: [
    { has: ["BREAD"], recommend: "CAKE", probability: 30, reason: "Bread buyers order cakes" },
    { has: ["COLO"], recommend: "DRAAS", probability: 55, reason: "Telecom rule, not ours" },
  ],
});

const brutus =
  (text: string): Transport =>
  async () => ({
    status: 200,
    body: { success: true, data: { text }, metadata: { model: "fake" } },
  });

let org: TestOrg;
let plain: TestOrg;
let admin: SessionUser;
let plainAdmin: SessionUser;

beforeAll(async () => {
  org = await createTestOrg(TAG);
  plain = await createTestOrg(`${TAG}p`);
  await db.organisation.updateMany({
    where: { id: { in: [org.id, plain.id] } },
    data: { onboardedAt: null },
  });
  admin = await org.user("admin", "ADMIN");
  plainAdmin = await plain.user("admin", "ADMIN");
}, 60_000);

afterAll(async () => {
  await org?.remove();
  await plain?.remove();
}, 60_000);

describe("onboarding's recommendation rules", () => {
  it("drafts only rules that name the drafted products, and saves nothing yet", async () => {
    const draft = await draftSetup(
      admin,
      { industry },
      { env, transport: brutus(reply), warn: () => {} },
    );
    expect(draft.source).toBe("ai");
    expect(draft.setup.rules).toEqual([
      expect.objectContaining({ has: ["BREAD"], recommend: "CAKE", probability: 0.3 }),
    ]);
    expect(await org.db.recommendationRule.count()).toBe(0);
  });

  it("refuses a kept rule naming a product the admin removed, and saves nothing", async () => {
    const draft = await draftSetup(
      admin,
      { industry },
      { env, transport: brutus(reply), warn: () => {} },
    );
    const withoutCake = {
      ...draft.setup,
      products: draft.setup.products.filter((p) => p.code !== "CAKE"),
    };
    const err = await caught(completeOnboarding(admin, withoutCake));
    expect(err.code).toBe("VALIDATION");
    expect(err.message).toMatch(/Recommendation rule 1/);
    expect(await org.db.product.count()).toBe(0);
    expect(await org.db.recommendationRule.count()).toBe(0);
  });

  it("saves the rules the admin confirmed, and they drive the recommendations", async () => {
    const draft = await draftSetup(
      admin,
      { industry },
      { env, transport: brutus(reply), warn: () => {} },
    );
    await completeOnboarding(admin, draft.setup);
    const rules = await org.db.recommendationRule.findMany();
    expect(rules).toEqual([
      expect.objectContaining({ number: 1, recommend: "CAKE", has: ["BREAD"], enabled: true }),
    ]);
    const hotel = await org.db.account.create({
      data: { name: `${TAG} Hotel`, sector: "RETAIL", ownerId: admin.id },
    });
    await org.db.subscription.create({
      data: { accountId: hotel.id, productCode: "BREAD", annualValue: 1, startDate: new Date() },
    });
    expect(await listRecommendations(admin, hotel.id)).toEqual([
      expect.objectContaining({ productCode: "CAKE", reasons: ["Bread buyers order cakes"] }),
    ]);
  });

  it("finishing again adds no rules twice", async () => {
    const draft = await draftSetup(
      admin,
      { industry },
      { env, transport: brutus(reply), warn: () => {} },
    );
    await completeOnboarding(admin, draft.setup);
    expect(await org.db.recommendationRule.count()).toBe(1);
  });

  it("the standard template leaves an organisation with no rules", async () => {
    await completeOnboarding(plainAdmin, templateSetup());
    expect(await plain.db.recommendationRule.count()).toBe(0);
  });
});
