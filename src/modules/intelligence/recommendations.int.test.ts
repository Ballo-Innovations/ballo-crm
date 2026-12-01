import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import type { Transport } from "@/lib/narrative-client";
import { logEngagementEvent } from "@/modules/engagement/mutations";
import { lusakaDate } from "@/modules/engagement/service";
import { ensureCatalogue } from "@/test/catalogue";

import { regenerateRecommendations } from "./mutations";
import { getOpportunityPrefill, listRecommendations } from "./queries";

// E5-03: recommendation cards on Account 360 and a prefilled deal from one of them.
const TAG = `rec${Date.now().toString(36)}`;
let rep: SessionUser;
let manager: SessionUser;
let stranger: SessionUser;
let accountId = "";

const silent = { warn: () => {} };
const env = { url: "https://brutus.test", apiKey: "test-key" };

beforeAll(async () => {
  await ensureCatalogue();
  const mk = async (suffix: string, role: "REP" | "MANAGER", teamId: string | null) => {
    const u = await db.user.create({
      data: { email: `${TAG}-${suffix}@test.local`, name: TAG, password: "x", role, teamId },
    });
    return { id: u.id, email: u.email, name: u.name, role: u.role, teamId: u.teamId };
  };
  rep = await mk("rep", "REP", `${TAG}-a`);
  manager = await mk("manager", "MANAGER", null);
  stranger = await mk("stranger", "REP", `${TAG}-b`);
  // Retail, one site, colocation only: rule 1 (DRAAS 0.55) is the only one of rules 1 to 5.
  accountId = (
    await db.account.create({
      data: { name: `${TAG} Kafue Foods`, sector: "RETAIL", lifecycle: "ACTIVE", ownerId: rep.id },
    })
  ).id;
  await db.subscription.create({
    data: {
      accountId,
      productCode: "COLO",
      annualValue: 150_000_00,
      startDate: new Date("2026-01-01T00:00:00Z"),
    },
  });
});

afterAll(async () => {
  const users = [rep.id, manager.id, stranger.id];
  await db.aiArtifact.deleteMany({ where: { refId: { startsWith: accountId } } });
  await db.auditLog.deleteMany({ where: { actorId: { in: users } } });
  await db.engagementEvent.deleteMany({ where: { accountId } });
  await db.account.deleteMany({ where: { id: accountId } });
  await db.user.deleteMany({ where: { id: { in: users } } });
});

const draas = async (user = rep) =>
  (await listRecommendations(user, accountId))!.find((c) => c.productCode === "DRAAS")!;

describe("listRecommendations", () => {
  it("an account with colocation and no DRaaS gets DRaaS with reasons (TC-40)", async () => {
    const card = await draas();
    expect(card).toMatchObject({
      productName: "Disaster Recovery as a Service",
      probability: 0.55,
      estimatedValue: 200_000_00,
      reasons: ["Colocation customers without disaster recovery"],
    });
  });

  it("with no AI text the narrative is the template, and nothing is called (TC-43)", async () => {
    const card = await draas();
    expect(card.narrativeSource).toBe("template");
    expect(card.narrative).toBe(
      "Recommend Disaster Recovery as a Service (55%): Colocation customers without disaster recovery.",
    );
  });

  it("logging a demo of DRaaS raises its probability by 0.20 (TC-41)", async () => {
    await logEngagementEvent(rep, {
      accountId,
      type: "DEMO",
      title: `${TAG} DRaaS demo`,
      productCode: "DRAAS",
      date: lusakaDate(new Date()),
    });
    const card = await draas();
    expect(card.probability).toBe(0.75);
    expect(card.reasons).toEqual([
      "Colocation customers without disaster recovery",
      "Has seen a demo of this product (+20%)",
    ]);
  });

  it("shows at most three cards, most likely first", async () => {
    const cards = (await listRecommendations(rep, accountId))!;
    expect(cards.length).toBeGreaterThanOrEqual(1);
    expect(cards.length).toBeLessThanOrEqual(3);
    expect(cards[0]!.productCode).toBe("DRAAS");
    const sorted = [...cards].sort((a, b) => b.probability - a.probability);
    expect(cards.map((c) => c.productCode)).toEqual(sorted.map((c) => c.productCode));
  });

  it("is null for an account on another team", async () => {
    expect(await listRecommendations(stranger, accountId)).toBeNull();
  });
});

describe("regenerateRecommendations", () => {
  const brutus = (text: string) => {
    let calls = 0;
    const transport: Transport = async () => {
      calls += 1;
      return { status: 200, body: { success: true, data: { text }, metadata: { model: "fake" } } };
    };
    return { transport, calls: () => calls };
  };

  it("a manager gets Brutus's words, stored on the recommendation and cached", async () => {
    const b = brutus("They already run colocation with us and saw the demo, so offer DRaaS now.");
    const cards = await regenerateRecommendations(manager, accountId, {
      env,
      transport: b.transport,
      ...silent,
    });
    expect(b.calls()).toBe(cards.length);
    expect(cards[0]).toMatchObject({ productCode: "DRAAS", narrativeSource: "ai" });
    const stored = await db.recommendation.findMany({ where: { accountId } });
    expect(stored).toHaveLength(cards.length);
    expect(stored.find((r) => r.productCode === "DRAAS")).toMatchObject({
      probability: 0.75,
      estimatedValue: 200_000_00,
      narrative: "They already run colocation with us and saw the demo, so offer DRaaS now.",
    });
    // The card on Account 360 now reads from the cache, with no call.
    const card = await draas();
    expect(card).toMatchObject({
      narrativeSource: "ai",
      narrative: "They already run colocation with us and saw the demo, so offer DRaaS now.",
    });
    const audit = await db.auditLog.findFirst({
      where: { actorId: manager.id, entity: "Recommendation", entityId: accountId },
    });
    expect(audit).not.toBeNull();
  });

  it("a reply with a number that is not in the facts is thrown away for the template", async () => {
    const b = brutus("There is a 99% chance they buy DRaaS for K1,000,000.");
    const cards = await regenerateRecommendations(manager, accountId, {
      env,
      transport: b.transport,
      ...silent,
    });
    expect(cards[0]).toMatchObject({ narrativeSource: "template" });
    expect(cards[0]!.narrative).toMatch(/^Recommend Disaster Recovery as a Service \(75%\): /);
    expect(
      (await db.recommendation.findFirst({ where: { accountId, productCode: "DRAAS" } }))!
        .narrative,
    ).toBe(cards[0]!.narrative);
  });

  it("with Brutus unreachable it stores the template and does not throw", async () => {
    const cards = await regenerateRecommendations(manager, accountId, {
      env,
      transport: async () => {
        throw new Error("ECONNREFUSED");
      },
      ...silent,
    });
    expect(cards.every((c) => c.narrativeSource === "template")).toBe(true);
  });

  it("is for managers and admins: a rep is refused", async () => {
    let err: unknown;
    try {
      await regenerateRecommendations(rep, accountId, { env, ...silent });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).code).toBe("FORBIDDEN");
  });
});

describe("getOpportunityPrefill (TC-42)", () => {
  it("gives the new deal the account, a name, the list price and the product", async () => {
    expect(await getOpportunityPrefill(rep, accountId, "DRAAS")).toEqual({
      accountId,
      name: `${TAG} Kafue Foods - Disaster Recovery as a Service`,
      amount: 200_000_00,
      productCodes: ["DRAAS"],
    });
  });

  it("is null for an unknown product or an account the user cannot see", async () => {
    expect(await getOpportunityPrefill(rep, accountId, "NOPE")).toBeNull();
    expect(await getOpportunityPrefill(stranger, accountId, "DRAAS")).toBeNull();
  });
});
