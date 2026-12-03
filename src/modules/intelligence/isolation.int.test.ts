import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import type { Transport } from "@/lib/narrative-client";
import { ensureCatalogue } from "@/test/catalogue";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import {
  computeRecommendations,
  countUnscoredDeals,
  generatePlaybook,
  lastNightlyRun,
  recomputeAccountOpportunities,
  recomputeOpportunity,
  refreshInsights,
  refreshRecommendations,
  regenerateRecommendations,
  rollUpAccountHealth,
  runNightlyJob,
  sectorMedianAmount,
  setInsightDismissed,
} from "./mutations";
import { setRuleEnabled, updateRule } from "./rules/mutations";
import { getRuleSettings } from "./rules/queries";
import {
  getOpportunityPrefill,
  getScoreView,
  getSectorWhitespace,
  listAccountDeals,
  listFocus,
  listInsights,
  listRecommendations,
} from "./queries";

// ADR-005: one organisation never reads or changes another's data through the intelligence
// module. Two organisations hold the same kind of data (the "Twin Foods" account is identical
// in both, down to its name). The user of A is an ADMIN, so no role or team filter is what
// hides B's rows: only the organisation is.
const TAG = `iso${Date.now().toString(36)}`;
const DAY = 86_400_000;
const NOW = new Date(`${new Date().toISOString().slice(0, 10)}T10:00:00Z`);
const OFFLINE = { env: { url: undefined, apiKey: undefined }, warn: () => {} };
const TWIN = "Twin Foods";

type World = {
  org: TestOrg;
  admin: SessionUser;
  twinId: string;
  shakyId: string;
  dealIds: string[];
  insightId: string;
};
let a: World;
let b: World;
let bBefore: Awaited<ReturnType<typeof snapshot>>;

/** Everything an organisation holds that this module reads or writes, read without the tenant client. */
async function snapshot(organisationId: string) {
  const where = { organisationId };
  const orderBy = { id: "asc" as const };
  return {
    accounts: await db.account.findMany({ where, orderBy }),
    deals: await db.opportunity.findMany({ where, orderBy }),
    history: await db.scoreHistory.findMany({ where, orderBy }),
    events: await db.engagementEvent.findMany({ where, orderBy }),
    insights: await db.insight.findMany({ where, orderBy }),
    recommendations: await db.recommendation.findMany({ where, orderBy }),
    rules: await db.recommendationRule.findMany({ where, orderBy }),
    plans: await db.accountPlan.findMany({ where, orderBy }),
    artifacts: await db.aiArtifact.findMany({ where, orderBy }),
    audit: await db.auditLog.findMany({ where, orderBy }),
  };
}

/** One organisation's data; `dealAmounts` gives it that many stale open deals. */
async function build(suffix: string, dealAmounts: number[]): Promise<World> {
  const org = await createTestOrg(`${TAG}${suffix}`);
  await ensureCatalogue(org.db);
  const admin = await org.user("admin", "ADMIN");
  // Retail, colocation only: DRaaS is recommended (rule 1), with the same facts in both.
  const twinId = (
    await org.db.account.create({
      data: { name: TWIN, sector: "RETAIL", lifecycle: "ACTIVE", ownerId: admin.id },
    })
  ).id;
  // At risk with revenue: an insight about this one account.
  const shakyId = (
    await org.db.account.create({
      data: {
        name: `${TAG}${suffix} Shaky Co`,
        sector: "ENERGY",
        lifecycle: "AT_RISK",
        ownerId: admin.id,
      },
    })
  ).id;
  for (const accountId of [twinId, shakyId]) {
    await org.db.subscription.create({
      data: {
        accountId,
        productCode: "COLO",
        annualValue: 150_000_00,
        startDate: new Date("2026-01-01T00:00:00Z"),
      },
    });
  }
  await org.db.engagementEvent.create({
    data: { accountId: shakyId, type: "NOTE", title: "Outage", meta: { escalation: "OPEN" } },
  });
  const dealIds: string[] = [];
  for (const [i, amount] of dealAmounts.entries()) {
    const deal = await org.db.opportunity.create({
      data: {
        accountId: shakyId,
        name: `${TAG}${suffix} deal ${i + 1}`,
        amount,
        weightedValue: amount,
        stage: "NEGOTIATE",
        ownerId: admin.id,
        closeDate: new Date(NOW.getTime() + 10 * DAY),
        lastActivityAt: new Date(NOW.getTime() - 45 * DAY),
        // Seeded numbers the engine has never seen: any recompute would change them.
        score: 88,
        grade: "PLATINUM",
      },
    });
    dealIds.push(deal.id);
  }
  await refreshInsights(org.db, NOW);
  const insight = await db.insight.findFirstOrThrow({
    where: { organisationId: org.id, accountId: shakyId },
  });
  return { org, admin, twinId, shakyId, dealIds, insightId: insight.id };
}

const code = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return e instanceof AppError ? e.code : `OTHER: ${String(e)}`;
  }
  return "OK";
};

beforeAll(async () => {
  a = await build("a", [100_000_00]);
  b = await build("b", [300_000_00, 500_000_00]);
  bBefore = await snapshot(b.org.id);
}, 300_000);

afterAll(async () => {
  await a?.org.remove();
  await b?.org.remove();
});

describe("lists and dashboards show only the user's organisation", () => {
  it("B holds data of its own (so there is something to leak)", () => {
    expect(bBefore.accounts).toHaveLength(2);
    expect(bBefore.deals).toHaveLength(2);
    expect(bBefore.insights.length).toBeGreaterThanOrEqual(2);
    expect(bBefore.rules).toHaveLength(6);
  });

  it("listFocus", async () => {
    const out = await listFocus(a.admin, NOW);
    expect(out.items.map((i) => i.id)).toEqual(a.dealIds);
  });

  it("getSectorWhitespace", async () => {
    const retail = await getSectorWhitespace(a.admin, "RETAIL", NOW);
    expect(retail.rows.map((r) => r.id)).toEqual([a.twinId]);
    const energy = await getSectorWhitespace(a.admin, "ENERGY", NOW);
    expect(energy.rows.map((r) => r.id)).toEqual([a.shakyId]);
  });

  it("listInsights, including the totals inside the organisation-wide insights", async () => {
    const feed = await listInsights(a.admin, { severity: null }, NOW);
    const own = new Set(
      (await db.insight.findMany({ where: { organisationId: a.org.id } })).map((i) => i.id),
    );
    expect(feed.items.length).toBeGreaterThanOrEqual(2);
    for (const i of feed.items) expect(own.has(i.id), i.title).toBe(true);
    expect(feed.items.some((i) => i.accountId === b.shakyId || i.accountId === b.twinId)).toBe(
      false,
    );
    expect(feed.items.some((i) => i.accountId === a.shakyId)).toBe(true);
    // A has one stale deal and B two: the count in A's insight is A's alone.
    const stale = feed.items.find((i) => i.type === "STALE_DEALS")!;
    expect(stale.title).toMatch(/^1 open deal has /);
  });

  it("sectorMedianAmount and countUnscoredDeals count the organisation's deals only", async () => {
    expect(await sectorMedianAmount(a.org.db, "ENERGY")).toBe(100_000_00);
    expect(await sectorMedianAmount(b.org.db, "ENERGY")).toBe(400_000_00);
    expect(await countUnscoredDeals(a.org.db)).toBe(1);
    expect(await countUnscoredDeals(b.org.db)).toBe(2);
  });
});

describe("a record of another organisation is not there, by id", () => {
  it("reads: empty or null", async () => {
    expect(await listAccountDeals(a.admin, b.shakyId)).toEqual([]);
    expect(await getScoreView(a.admin, b.dealIds[0]!, NOW)).toBeNull();
    expect(await listRecommendations(a.admin, b.twinId, NOW)).toBeNull();
    expect(await getOpportunityPrefill(a.admin, b.twinId, "DRAAS")).toBeNull();
    // The same calls on A's own records do answer, so the nulls above are the organisation.
    expect((await listAccountDeals(a.admin, a.shakyId)).map((d) => d.id)).toEqual(a.dealIds);
    expect(await listRecommendations(a.admin, a.twinId, NOW)).not.toBeNull();
  });

  it("writes by a user: NOT_FOUND", async () => {
    expect(await code(regenerateRecommendations(a.admin, b.twinId, OFFLINE))).toBe("NOT_FOUND");
    expect(await code(setInsightDismissed(a.admin, b.insightId, true))).toBe("NOT_FOUND");
    expect(await code(generatePlaybook(a.admin, b.shakyId, NOW))).toBe("NOT_FOUND");
    // E12-20: B's recommendation rules cannot be edited or switched off from A.
    const bRule = bBefore.rules[0]!;
    expect(await code(setRuleEnabled(a.admin, bRule.id, false))).toBe("NOT_FOUND");
    expect(
      await code(
        updateRule(a.admin, bRule.id, {
          recommend: "DRAAS",
          has: ["COLO"],
          probability: 0.9,
          reason: "Changed from A",
        }),
      ),
    ).toBe("NOT_FOUND");
  });

  it("A's recommendations run A's rules only (E12-20)", async () => {
    // A switches its rule 1 off; B's identical account still gets DRaaS from B's own rule 1.
    const aRules = (await getRuleSettings(a.admin)).rules;
    expect(aRules.some((r) => bBefore.rules.some((x) => x.id === r.id))).toBe(false);
    const aRule1 = aRules.find((r) => r.number === 1)!;
    await setRuleEnabled(a.admin, aRule1.id, false);
    const mine = await computeRecommendations(a.org.db, a.twinId, NOW);
    expect(mine!.results.some((r) => r.ruleIds.includes(1))).toBe(false);
    const theirs = await computeRecommendations(b.org.db, b.twinId, NOW);
    expect(theirs!.results.find((r) => r.productCode === "DRAAS")?.ruleIds).toContain(1);
    await setRuleEnabled(a.admin, aRule1.id, true);
  });

  it("the engine on A's client: nothing found, nothing done", async () => {
    expect(await recomputeOpportunity(a.org.db, b.dealIds[0]!, { now: NOW })).toBeNull();
    expect(await recomputeAccountOpportunities(a.org.db, b.shakyId, { now: NOW })).toBe(0);
    expect(await computeRecommendations(a.org.db, b.twinId, NOW)).toBeNull();
    expect(await refreshRecommendations(a.org.db, b.twinId, { now: NOW, deps: OFFLINE })).toEqual(
      [],
    );
    expect(await rollUpAccountHealth(a.org.db, { accountIds: [b.shakyId, b.twinId] })).toEqual({
      accounts: 0,
      changed: 0,
    });
  });
});

describe("jobs and caches stay inside the organisation", () => {
  it("A's nightly job scores, warms and audits A only", async () => {
    const out = await runNightlyJob({ actor: a.admin, now: NOW, deps: OFFLINE });
    expect(out.opportunities).toBe(1);
    expect(await countUnscoredDeals(a.org.db)).toBe(0);
    expect(await lastNightlyRun(a.org.db)).not.toBeNull();
    // B was not scored, has no job run on record and nothing was warmed for it.
    expect(await countUnscoredDeals(b.org.db)).toBe(2);
    expect(await lastNightlyRun(b.org.db)).toBeNull();
    expect(await db.recommendation.count({ where: { organisationId: b.org.id } })).toBe(0);
    expect(await db.aiArtifact.count({ where: { organisationId: b.org.id } })).toBe(0);
    expect(await db.recommendation.count({ where: { organisationId: a.org.id } })).toBeGreaterThan(
      0,
    );
  });

  it("AI words cached for A's account are not served to B's identical account", async () => {
    const text = "They already have colocation with us, so offer disaster recovery next.";
    const transport: Transport = async () => ({
      status: 200,
      body: { success: true, data: { text }, metadata: { model: "fake" } },
    });
    await regenerateRecommendations(a.admin, a.twinId, {
      env: { url: "https://brutus.test", apiKey: "k" },
      transport,
      warn: () => {},
    });
    const draas = async (w: World) =>
      (await listRecommendations(w.admin, w.twinId))!.find((c) => c.productCode === "DRAAS")!;
    expect(await draas(a)).toMatchObject({ narrativeSource: "ai", narrative: text });
    // Same account name, same facts, so the same prompt: only the organisation differs.
    const theirs = await draas(b);
    expect(theirs.probability).toBe((await draas(a)).probability);
    expect(theirs.narrativeSource).toBe("template");
    expect(theirs.narrative).not.toBe(text);
  });
});

describe("afterwards", () => {
  it("every row of B is exactly as it was", async () => {
    expect(await snapshot(b.org.id)).toEqual(bBefore);
  });
});
