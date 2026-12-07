import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import type { Transport } from "@/lib/narrative-client";
import { LOST_STAGE, WON_STAGE } from "@/modules/pipeline/types";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { closedDeals, getWinLoss } from "./queries";

// E21-10: win and loss insights from an organisation's own closed deals. Read with stage times,
// sources and engagement; worded by a fake Brutus and checked; nothing from another organisation.
const TAG = `wl${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const env = { url: "https://brutus.test", apiKey: "test-key" };
const NOW = new Date("2027-05-10T08:00:00Z");
const ago = (d: number) => new Date(NOW.getTime() - d * 24 * 60 * 60 * 1000);
let org: TestOrg;
let other: TestOrg;
let manager: SessionUser;
let otherManager: SessionUser;
let firstOpen = "";

const brutus =
  (text: string): Transport =>
  async () => ({
    status: 200,
    body: { success: true, data: { text }, metadata: { model: "fake" } },
  });

beforeAll(async () => {
  org = await createTestOrg(TAG);
  other = await createTestOrg(`${TAG}o`);
  manager = await org.user("mgr", "MANAGER");
  otherManager = await other.user("mgr", "MANAGER");
  firstOpen = (
    await org.db.pipelineStage.findFirstOrThrow({
      where: { key: { notIn: [WON_STAGE, LOST_STAGE] } },
      orderBy: { order: "asc" },
    })
  ).key;
  const account = await org.db.account.create({
    data: { name: "Acme", sector: "RETAIL", ownerId: manager.id },
  });
  // 11 closed: 6 won, 5 lost (4 on price). Each sat 10 days in the first stage.
  for (let i = 0; i < 11; i++) {
    const won = i < 6;
    const deal = await org.db.opportunity.create({
      data: {
        name: `Deal ${i}`,
        accountId: account.id,
        ownerId: manager.id,
        amount: 100_00,
        closeDate: ago(1),
        createdAt: ago(40),
        stage: won ? WON_STAGE : LOST_STAGE,
        wonAt: won ? ago(20) : null,
        lostReason: won ? null : i < 10 ? "Price" : "Timing",
      },
    });
    await org.db.stageChange.createMany({
      data: [
        {
          opportunityId: deal.id,
          fromStage: firstOpen,
          toStage: won ? WON_STAGE : LOST_STAGE,
          at: ago(30),
        },
      ],
    });
    if (i === 0) {
      await org.db.lead.create({
        data: {
          company: "Acme",
          contactName: "A",
          sector: "RETAIL",
          channel: "WEB_FORM",
          status: "CONVERTED",
          convertedOpportunityId: deal.id,
        },
      });
    }
  }
}, 120_000);

afterAll(async () => {
  await org.remove();
  await other.remove();
}, 60_000);

describe("win and loss insights (E21-10)", () => {
  it("reads closed deals with stage times, source and loss reason", async () => {
    const deals = await closedDeals(manager, NOW);
    expect(deals).toHaveLength(11);
    const stageName = (await org.db.pipelineStage.findFirstOrThrow({ where: { key: firstOpen } }))
      .name;
    expect(deals.every((d) => d.stageDays[stageName] === 10)).toBe(true);
    expect(deals.filter((d) => d.source !== "Added by hand")).toHaveLength(1);
    expect(deals.filter((d) => d.lostReason === "Price")).toHaveLength(4);
    expect(deals.find((d) => d.won)?.days).toBe(20);
  });

  it("words the findings with Brutus when the wording sticks to them", async () => {
    const w = await getWinLoss(manager, NOW, {
      env,
      transport: brutus(
        "You won 6 of 11. The most common reason for losing is Price, so look at your prices.",
      ),
      warn: () => {},
    });
    if (!w.enough) throw new Error("expected enough");
    expect(w.source).toBe("ai");
    expect(w.findings[0]).toBe("You won 6 of 11 closed opportunities (55%).");
    expect(w.lossReasons[0]).toEqual({ reason: "Price", count: 4 });
  });

  it("falls back to the findings when Brutus invents a number", async () => {
    await org.db.aiArtifact.deleteMany({});
    const w = await getWinLoss(manager, NOW, {
      env,
      transport: brutus("You won 90% of deals this year."),
      warn: () => {},
    });
    expect(w.source).toBe("template");
    expect(w.summary).toMatch(/^You won 6 of 11 closed opportunities/);
  });

  it("another organisation has too few deals and sees none of these", async () => {
    const w = await getWinLoss(otherManager, NOW, { env, transport: brutus("x."), warn: () => {} });
    expect(w).toMatchObject({ enough: false, closed: 0, needed: 10, summary: null });
  });
});
