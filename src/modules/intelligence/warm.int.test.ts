import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import type { Transport } from "@/lib/narrative-client";
import { ensureCatalogue } from "@/test/catalogue";

import { warmDemoCache, withFocusOneLiners } from "./mutations";
import { listFocus, listRecommendations } from "./queries";

// E10-02: the demo warm-up fills Recommendation and AiArtifact for every recommendation and
// Focus List row, with template text when Brutus is unreachable, so the screens show text with
// the network off (TC-43, TC-83). Brutus is never called: the transport is a fake.
const TAG = `wm${Date.now().toString(36)}`;
const NOW = new Date(`${new Date().toISOString().slice(0, 10)}T10:00:00Z`);
const offline = {
  env: { url: undefined, apiKey: undefined },
  warn: () => {},
};
let rep: SessionUser;
let accountId = "";
let dealId = "";

beforeAll(async () => {
  await ensureCatalogue();
  const u = await db.user.create({
    data: { email: `${TAG}@test.local`, name: TAG, password: "x", role: "REP", teamId: TAG },
  });
  rep = { id: u.id, email: u.email, name: u.name, role: u.role, teamId: u.teamId };
  accountId = (
    await db.account.create({
      data: { name: `${TAG} Kafue Foods`, sector: "RETAIL", lifecycle: "ACTIVE", ownerId: u.id },
    })
  ).id;
  await db.subscription.create({
    data: {
      accountId,
      productCode: "COLO",
      annualValue: 150_000_00,
      startDate: new Date("2025-01-01T00:00:00Z"),
    },
  });
  dealId = (
    await db.opportunity.create({
      data: {
        accountId,
        ownerId: u.id,
        name: `${TAG} Racks`,
        amount: 500_000_00,
        weightedValue: 200_000_00,
        stage: "NEGOTIATE",
        grade: "GOLD",
        score: 60,
        productCodes: ["COLO"],
        closeDate: new Date(NOW.getTime() + 10 * 86_400_000),
        lastActivityAt: new Date(NOW.getTime() - 86_400_000),
        explanation: { nextBestActions: ["Add a technical stakeholder"] },
      },
    })
  ).id;
});

afterAll(async () => {
  await db.aiArtifact.deleteMany({
    where: { OR: [{ refId: { startsWith: accountId } }, { refId: dealId }] },
  });
  await db.opportunity.deleteMany({ where: { accountId } });
  await db.account.deleteMany({ where: { id: accountId } });
  await db.user.deleteMany({ where: { id: rep.id } });
});

describe("warmDemoCache with Brutus unreachable", () => {
  it("stores the account's recommendations with template narratives", async () => {
    const out = await warmDemoCache({ now: NOW, deps: offline });
    expect(out.recommendations).toBeGreaterThanOrEqual(1);
    const stored = await db.recommendation.findMany({ where: { accountId } });
    const draas = stored.find((r) => r.productCode === "DRAAS")!;
    expect(draas).toMatchObject({
      probability: 0.55,
      estimatedValue: 200_000_00,
      narrative:
        "Recommend Disaster Recovery as a Service (55%): Colocation customers without disaster recovery.",
    });
  });

  it("caches every recommendation's text in AiArtifact, marked as the template", async () => {
    const rows = await db.aiArtifact.findMany({
      where: { kind: "RECO_NARRATIVE", refId: { startsWith: accountId } },
    });
    const stored = await db.recommendation.findMany({ where: { accountId } });
    expect(rows).toHaveLength(stored.length);
    expect(rows.every((r) => r.model === "template" && r.output.startsWith("Recommend "))).toBe(
      true,
    );
    // The card reads that cache and still knows it is template text, not AI.
    const card = (await listRecommendations(rep, accountId, NOW))!.find(
      (c) => c.productCode === "DRAAS",
    )!;
    expect(card.narrativeSource).toBe("template");
    expect(card.narrative).toMatch(/^Recommend Disaster Recovery as a Service \(55%\)/);
  });

  it("caches the one-liner of every Focus List row", async () => {
    const row = await db.aiArtifact.findFirst({ where: { kind: "FOCUS_ONELINER", refId: dealId } });
    expect(row).toMatchObject({
      model: "template",
      output: "Closes in 10 days. Next: add a technical stakeholder.",
    });
    // The page then reads it with no call at all, and shows it as template text.
    let calls = 0;
    const transport: Transport = async () => {
      calls += 1;
      return { status: 500, body: null };
    };
    const list = await withFocusOneLiners(await listFocus(rep, NOW), {
      env: { url: "https://brutus.test", apiKey: "k" },
      transport,
      warn: () => {},
    });
    expect(calls).toBe(0);
    expect(list.items[0]).toMatchObject({
      reason: "Closes in 10 days. Next: add a technical stakeholder.",
      reasonSource: "template",
    });
  });

  it("a second run adds no rows", async () => {
    const count = () =>
      db.aiArtifact.count({
        where: { OR: [{ refId: { startsWith: accountId } }, { refId: dealId }] },
      });
    const before = await count();
    await warmDemoCache({ now: NOW, deps: offline });
    expect(await count()).toBe(before);
  });
});

describe("warmDemoCache with Brutus answering", () => {
  it("stores Brutus's words where they pass the check, and marks them as AI", async () => {
    await db.aiArtifact.deleteMany({
      where: { OR: [{ refId: { startsWith: accountId } }, { refId: dealId }] },
    });
    const transport: Transport = async ({ body }) => {
      // E5-07: the crm-narrative task is sent the facts as a list, not one prompt string.
      const prompt = (body as { payload: { facts: string[] } }).payload.facts.join("\n");
      const text = prompt.includes(`${TAG} Racks`)
        ? "Closes in 10 days, so add a technical stakeholder now."
        : prompt.includes(`${TAG} Kafue Foods`) && prompt.includes("Disaster Recovery")
          ? "They already have colocation with us, so offer disaster recovery next."
          : "There is a 99% chance."; // rejected: falls back to the template
      return { status: 200, body: { success: true, data: { text }, metadata: { model: "fake" } } };
    };
    let paced = 0;
    let called = 0;
    await warmDemoCache({
      now: NOW,
      deps: {
        env: { url: "https://brutus.test", apiKey: "k" },
        transport: async (call) => {
          called += 1;
          return transport(call);
        },
        warn: () => {},
      },
      // The real pacing spaces calls 1.5 s apart; counting is enough here.
      pace: async () => {
        paced += 1;
      },
    });
    // Every call to Brutus waited for its turn first (the warm-up is paced, E10-02).
    expect(called).toBeGreaterThan(0);
    expect(paced).toBe(called);
    const card = (await listRecommendations(rep, accountId, NOW))!.find(
      (c) => c.productCode === "DRAAS",
    )!;
    expect(card).toMatchObject({
      narrativeSource: "ai",
      narrative: "They already have colocation with us, so offer disaster recovery next.",
    });
    const focus = await db.aiArtifact.findFirstOrThrow({
      where: { kind: "FOCUS_ONELINER", refId: dealId },
    });
    expect(focus).toMatchObject({
      model: "fake",
      output: "Closes in 10 days, so add a technical stakeholder now.",
    });
  }, 300_000);
});
