import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import type { AppError } from "@/lib/errors";
import type { Transport } from "@/lib/narrative-client";
import { recomputeOpportunity } from "@/modules/intelligence/mutations";
import { changeOpportunityStage, saveStageSettings } from "@/modules/pipeline/mutations";
import { getStageConfig } from "@/modules/pipeline/queries";
import { DEFAULT_STAGE_CONFIG } from "@/modules/pipeline/service";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { completeOnboarding, draftSetup, skipOnboarding } from "./mutations";
import { templateSetup } from "./service";

// ADR-005 onboarding against a real database. Brutus is a fake transport: no test calls it.
const TAG = `ob${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const env = { url: "https://brutus.test", apiKey: "test-key" };
const quiet = () => {};
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;

const industry = "We supply packaged foods to supermarkets and hotels across Zambia.";
const reply = JSON.stringify({
  stages: [
    { stage: "QUALIFY", name: "New enquiry", probability: 15 },
    { stage: "PROPOSE", name: "Quote sent", probability: 50 },
    { stage: "NEGOTIATE", name: "Terms agreed", probability: 80 },
  ],
  products: [{ code: "MAIZE", name: "Maize meal supply", category: "Staples", pricePerYear: 2500 }],
});

function brutus(text: string | null) {
  let calls = 0;
  const transport: Transport = async () => {
    calls += 1;
    if (text === null) throw new Error("network down");
    return { status: 200, body: { success: true, data: { text }, metadata: { model: "fake" } } };
  };
  return { deps: { env, transport, warn: quiet }, calls: () => calls };
}

let org: TestOrg;
let other: TestOrg;
let admin: SessionUser;
let rep: SessionUser;

beforeAll(async () => {
  org = await createTestOrg(TAG);
  other = await createTestOrg(`${TAG}x`);
  await db.organisation.updateMany({
    where: { id: { in: [org.id, other.id] } },
    data: { onboardedAt: null },
  });
  admin = await org.user("admin", "ADMIN");
  rep = await org.user("rep", "REP");
}, 60_000);

afterAll(async () => {
  await org.remove();
  await other.remove();
}, 60_000);

describe("draftSetup", () => {
  it("is for admins only", async () => {
    expect((await caught(draftSetup(rep, { industry }, brutus(reply).deps))).code).toBe(
      "FORBIDDEN",
    );
  });

  it("needs a real description before it asks Brutus", async () => {
    const fake = brutus(reply);
    const err = await caught(draftSetup(admin, { industry: "Food" }, fake.deps));
    expect(err.code).toBe("VALIDATION");
    expect(fake.calls()).toBe(0);
  });

  it("returns Brutus's draft, keeps the description, and saves nothing to the pipeline yet", async () => {
    const draft = await draftSetup(admin, { industry }, brutus(reply).deps);
    expect(draft.source).toBe("ai");
    expect(draft.setup.stages.find((s) => s.stage === "QUALIFY")).toMatchObject({
      name: "New enquiry",
      probability: 0.15,
    });
    expect(draft.setup.stages.find((s) => s.stage === "DISCOVER")?.enabled).toBe(false);
    expect(draft.setup.products).toEqual([
      { code: "MAIZE", name: "Maize meal supply", category: "Staples", listPrice: 250_000 },
    ]);

    const saved = await db.organisation.findUniqueOrThrow({ where: { id: org.id } });
    expect(saved.industry).toBe(industry);
    expect(saved.onboardedAt).toBeNull();
    expect(await org.db.pipelineStage.count()).toBe(0);
    expect(await org.db.product.count()).toBe(0);
  });

  it("answers the same description from the cache, without calling Brutus again", async () => {
    const fake = brutus(reply);
    const draft = await draftSetup(admin, { industry }, fake.deps);
    expect(draft.source).toBe("ai");
    expect(fake.calls()).toBe(0);
  });

  it.each([
    ["Brutus is down", null],
    ["Brutus sends something that is not a setup", "Sure! Five stages would suit you."],
    [
      "Brutus sends probabilities that go down",
      JSON.stringify({
        stages: [
          { stage: "QUALIFY", name: "A", probability: 70 },
          { stage: "PROPOSE", name: "B", probability: 20 },
        ],
        products: [],
      }),
    ],
  ])("falls back to the standard template when %s", async (_what, text) => {
    const draft = await draftSetup(
      admin,
      { industry: `${industry} (${_what})` },
      brutus(text).deps,
    );
    expect(draft).toEqual({ setup: templateSetup(), source: "template" });
  });

  it("keeps one organisation's cached draft away from another", async () => {
    const otherAdmin = await other.user("admin", "ADMIN");
    const fake = brutus(null);
    // Same description, other organisation: no cache hit, Brutus is down, so the template.
    const draft = await draftSetup(otherAdmin, { industry }, fake.deps);
    expect(draft.source).toBe("template");
    expect(fake.calls()).toBe(1);
  });
});

describe("completeOnboarding", () => {
  it("is for admins only", async () => {
    expect((await caught(completeOnboarding(rep, templateSetup()))).code).toBe("FORBIDDEN");
  });

  it("refuses a setup that breaks the stage rules, and saves nothing", async () => {
    const bad = templateSetup();
    bad.stages = bad.stages.map((s) => (s.stage === "PROPOSE" ? { ...s, probability: 0.05 } : s));
    expect((await caught(completeOnboarding(admin, bad))).code).toBe("VALIDATION");
    expect(await org.db.pipelineStage.count()).toBe(0);
  });

  it("saves the stages and products, marks the organisation set up, and audits it", async () => {
    const draft = await draftSetup(admin, { industry }, brutus(reply).deps);
    await completeOnboarding(admin, draft.setup, new Date("2026-12-02T08:00:00Z"));

    const config = await getStageConfig(org.db);
    expect(config.QUALIFY).toMatchObject({ name: "New enquiry", probability: 0.15, enabled: true });
    expect(config.DISCOVER.enabled).toBe(false);
    expect(config.CLOSED_WON).toEqual(DEFAULT_STAGE_CONFIG.CLOSED_WON);
    expect(await org.db.product.findMany({ select: { code: true, listPrice: true } })).toEqual([
      { code: "MAIZE", listPrice: 250_000 },
    ]);
    const saved = await db.organisation.findUniqueOrThrow({ where: { id: org.id } });
    expect(saved.onboardedAt?.toISOString()).toBe("2026-12-02T08:00:00.000Z");
    const audits = await org.db.auditLog.findMany({
      where: { entity: { in: ["Organisation", "PipelineStage"] }, action: "UPDATE" },
    });
    expect(audits.map((a) => a.entity)).toEqual(
      expect.arrayContaining(["Organisation", "PipelineStage"]),
    );
  });

  it("can be run again without duplicating products", async () => {
    const draft = await draftSetup(admin, { industry }, brutus(reply).deps);
    await completeOnboarding(admin, draft.setup);
    expect(await org.db.product.count()).toBe(1);
  });

  it("leaves the other organisation's pipeline and catalogue untouched", async () => {
    expect(await getStageConfig(other.db)).toEqual(DEFAULT_STAGE_CONFIG);
    expect(await other.db.product.count()).toBe(0);
  });
});

describe("stage settings in use", () => {
  let dealId = "";

  beforeAll(async () => {
    const account = await org.db.account.create({
      data: { name: `${TAG} Kafue Stores`, sector: "RETAIL", ownerId: admin.id },
    });
    const deal = await org.db.opportunity.create({
      data: {
        name: `${TAG} Supply deal`,
        accountId: account.id,
        ownerId: admin.id,
        amount: 10_000_000,
        stage: "PROPOSE",
        closeDate: new Date("2027-03-31"),
        budgetConfirmed: true,
      },
    });
    dealId = deal.id;
  }, 60_000);

  it("scores a deal with the organisation's own win probability and stage name", async () => {
    const mine = await recomputeOpportunity(org.db, dealId);
    const stage = mine?.factors.find((f) => f.key === "stage");
    expect(stage).toMatchObject({ value: 0.5, label: "Stage: Quote sent" });

    const defaults = Object.values(DEFAULT_STAGE_CONFIG);
    await saveStageSettings(
      admin,
      defaults.map((s) =>
        s.stage === "PROPOSE" ? { ...s, name: "Quote sent", probability: 0.3 } : s,
      ),
    );
    // Saving rescored the deal: read what is stored.
    const stored = await org.db.opportunity.findUniqueOrThrow({ where: { id: dealId } });
    const factor = (
      stored.explanation as { factors: { key: string; value: number }[] }
    ).factors.find((f) => f.key === "stage");
    expect(factor?.value).toBe(0.3);
    expect(stored.score).toBeLessThan(mine!.score);
  });

  it("will not switch off a stage that still holds open deals", async () => {
    const settings = Object.values(DEFAULT_STAGE_CONFIG).map((s) =>
      s.stage === "PROPOSE" ? { ...s, enabled: false } : s,
    );
    const err = await caught(saveStageSettings(admin, settings));
    expect(err.code).toBe("CONFLICT");
    expect(err.message).toMatch(/1 open deal/);
  });

  it("will not move a deal into a stage the organisation has switched off", async () => {
    const settings = Object.values(DEFAULT_STAGE_CONFIG).map((s) =>
      s.stage === "DISCOVER" ? { ...s, enabled: false } : s,
    );
    await saveStageSettings(admin, settings);
    const err = await caught(changeOpportunityStage(admin, dealId, { stage: "DISCOVER" }));
    expect(err.code).toBe("VALIDATION");
    await expect(
      changeOpportunityStage(admin, dealId, { stage: "NEGOTIATE" }),
    ).resolves.toMatchObject({ stage: "NEGOTIATE" });
  });

  it("only an admin may change the stages", async () => {
    const err = await caught(saveStageSettings(rep, Object.values(DEFAULT_STAGE_CONFIG)));
    expect(err.code).toBe("FORBIDDEN");
  });
});

describe("skipOnboarding", () => {
  it("marks the organisation set up with the standard stages and no products", async () => {
    const otherAdmin = await other.user("skipper", "ADMIN");
    await skipOnboarding(otherAdmin, new Date("2026-12-02T09:00:00Z"));
    const saved = await db.organisation.findUniqueOrThrow({ where: { id: other.id } });
    expect(saved.onboardedAt?.toISOString()).toBe("2026-12-02T09:00:00.000Z");
    expect(await getStageConfig(other.db)).toEqual(DEFAULT_STAGE_CONFIG);
  });
});
