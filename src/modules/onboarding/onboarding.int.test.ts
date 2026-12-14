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

// Plainly B2B: no pack's keywords, so the B2B template is the fallback.
const industry = "We install fibre and managed networks for businesses across Zambia.";
const reply = JSON.stringify({
  stages: [
    { name: "New enquiry", probability: 15 },
    { name: "Quote sent", probability: 50 },
    { name: "Terms agreed", probability: 80 },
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
    // E12-17: Brutus proposes the company's own open stages; they get keys when confirmed.
    expect(draft.setup.stages.map((s) => [s.stage, s.name, s.probability])).toEqual([
      [null, "New enquiry", 0.15],
      [null, "Quote sent", 0.5],
      [null, "Terms agreed", 0.8],
      ["CLOSED_WON", "Closed won", 1],
      ["CLOSED_LOST", "Closed lost", 0],
    ]);
    expect(draft.setup.products).toEqual([
      { code: "MAIZE", name: "Maize meal supply", category: "Staples", listPrice: 250_000 },
    ]);

    const saved = await db.organisation.findUniqueOrThrow({ where: { id: org.id } });
    expect(saved.industry).toBe(industry);
    expect(saved.onboardedAt).toBeNull();
    expect(await getStageConfig(org.db)).toEqual(DEFAULT_STAGE_CONFIG);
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
    expect(await getStageConfig(org.db)).toEqual(DEFAULT_STAGE_CONFIG);
  });

  it("saves the stages and products, marks the organisation set up, and audits it", async () => {
    const draft = await draftSetup(admin, { industry }, brutus(reply).deps);
    await completeOnboarding(admin, draft.setup, new Date("2026-12-02T08:00:00Z"));

    const config = await getStageConfig(org.db);
    expect(config.map((s) => [s.stage, s.name, s.probability])).toEqual([
      ["NEW_ENQUIRY", "New enquiry", 0.15],
      ["QUOTE_SENT", "Quote sent", 0.5],
      ["TERMS_AGREED", "Terms agreed", 0.8],
      ["CLOSED_WON", "Closed won", 1],
      ["CLOSED_LOST", "Closed lost", 0],
    ]);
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
    // The same stages, under the same keys: nothing renamed, nothing added.
    expect((await getStageConfig(org.db)).map((s) => s.stage)).toEqual([
      "NEW_ENQUIRY",
      "QUOTE_SENT",
      "TERMS_AGREED",
      "CLOSED_WON",
      "CLOSED_LOST",
    ]);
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
        stage: "QUOTE_SENT",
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

    const current = await getStageConfig(org.db);
    await saveStageSettings(
      admin,
      current.map((s) => (s.stage === "QUOTE_SENT" ? { ...s, probability: 0.3 } : { ...s })),
    );
    // Saving rescored the deal: read what is stored.
    const stored = await org.db.opportunity.findUniqueOrThrow({ where: { id: dealId } });
    const factor = (
      stored.explanation as { factors: { key: string; value: number }[] }
    ).factors.find((f) => f.key === "stage");
    expect(factor?.value).toBe(0.3);
    expect(stored.score).toBeLessThan(mine!.score);
  });

  it("will not remove a stage that still holds a deal", async () => {
    const rows = (await getStageConfig(org.db))
      .filter((s) => s.stage !== "QUOTE_SENT")
      .map((s) => ({ ...s }));
    const err = await caught(saveStageSettings(admin, rows));
    expect(err.code).toBe("CONFLICT");
    expect(err.message).toMatch(/1 deal/);
  });

  it("will not move a deal into a stage the organisation has removed", async () => {
    const rows = (await getStageConfig(org.db))
      .filter((s) => s.stage !== "NEW_ENQUIRY")
      .map((s) => ({ ...s }));
    await saveStageSettings(admin, rows);
    const err = await caught(changeOpportunityStage(admin, dealId, { stage: "NEW_ENQUIRY" }));
    expect(err.code).toBe("VALIDATION");
    await expect(
      changeOpportunityStage(admin, dealId, { stage: "TERMS_AGREED" }),
    ).resolves.toMatchObject({ stage: "TERMS_AGREED" });
  });

  it("only an admin may change the stages", async () => {
    const err = await caught(saveStageSettings(rep, [...(await getStageConfig(org.db))]));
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
