import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";

import { ensureCatalogue } from "@/test/catalogue";

import { refreshInsights, setInsightDismissed } from "./mutations";
import { listInsights, parseInsightFilter } from "./queries";

// E5-06: the insights feed is generated from the data, lists what is not dismissed, and a
// dismissal persists through the next run (TC-44).
const TAG = `ins${Date.now().toString(36)}`;
const DAY = 86_400_000;
const NOW = new Date();
let rep: SessionUser;
let stranger: SessionUser;
let readonly: SessionUser;
let accountId = "";

beforeAll(async () => {
  await ensureCatalogue();
  const mk = async (suffix: string, role: "REP" | "READONLY", teamId: string | null) => {
    const u = await db.user.create({
      data: { email: `${TAG}-${suffix}@test.local`, name: TAG, password: "x", role, teamId },
    });
    return { id: u.id, email: u.email, name: u.name, role: u.role, teamId: u.teamId };
  };
  rep = await mk("rep", "REP", `${TAG}-a`);
  stranger = await mk("stranger", "REP", `${TAG}-b`);
  readonly = await mk("ro", "READONLY", null);
  // An at-risk account with revenue: one AT_RISK_ACCOUNT insight of its own.
  accountId = (
    await db.account.create({
      data: { name: `${TAG} Shaky Co`, sector: "ENERGY", lifecycle: "AT_RISK", ownerId: rep.id },
    })
  ).id;
  await db.subscription.create({
    data: {
      accountId,
      productCode: "COLO",
      annualValue: 2_000_000_000, // the biggest at-risk ARR there is, so it is in the top three
      startDate: new Date("2026-01-01T00:00:00Z"),
    },
  });
  // A stale open deal and one closing soon with no budget: two global warnings.
  await db.opportunity.create({
    data: {
      accountId,
      name: `${TAG} stale`,
      amount: 100_000_00,
      stage: "NEGOTIATE",
      ownerId: rep.id,
      closeDate: new Date(NOW.getTime() + 10 * DAY),
      lastActivityAt: new Date(NOW.getTime() - 45 * DAY),
    },
  });
});

afterAll(async () => {
  await db.insight.deleteMany({ where: { accountId } });
  await db.auditLog.deleteMany({ where: { actorId: { in: [rep.id, stranger.id, readonly.id] } } });
  await db.opportunity.deleteMany({ where: { accountId } });
  await db.account.deleteMany({ where: { id: accountId } });
  await db.user.deleteMany({ where: { id: { in: [rep.id, stranger.id, readonly.id] } } });
  // Leave the feed describing the data that is left.
  await refreshInsights();
});

describe("refreshInsights and listInsights", () => {
  it("tells an account's owner about a new warning on it, once", async () => {
    await db.insight.deleteMany({ where: { accountId } });
    await db.notification.deleteMany({ where: { userId: rep.id } });
    await refreshInsights(NOW);
    const notes = await db.notification.findMany({ where: { userId: rep.id, kind: "INSIGHT" } });
    expect(notes.map((n) => n.title)).toContain(`${TAG} Shaky Co is at risk`);
    expect(notes.find((n) => n.title.endsWith("is at risk"))?.href).toBe(
      `/accounts?open=${accountId}`,
    );
    // A rerun keeps the insight, so it is not news.
    await refreshInsights(NOW);
    expect(await db.notification.count({ where: { userId: rep.id, kind: "INSIGHT" } })).toBe(
      notes.length,
    );
  });

  it("generates the feed from the data, with a type, severity and link on each", async () => {
    const out = await refreshInsights(NOW);
    expect(out.total).toBeGreaterThanOrEqual(4);
    const feed = await listInsights(rep, { severity: null }, NOW);
    const mine = feed.items.find((i) => i.accountId === accountId)!;
    expect(mine).toMatchObject({
      type: "AT_RISK_ACCOUNT",
      severity: "WARNING",
      title: `${TAG} Shaky Co is at risk`,
      linkHref: `/accounts?open=${accountId}`,
    });
    const types = new Set(feed.items.map((i) => i.type));
    for (const t of [
      "STALE_DEALS",
      "CLOSING_WITHOUT_BUDGET",
      "NO_ECONOMIC_BUYER",
      "AT_RISK_ACCOUNT",
    ]) {
      expect(types.has(t as never), t).toBe(true);
    }
    expect(feed.types.length).toBe(types.size);
    for (const i of feed.items) expect(i.linkHref.startsWith("/")).toBe(true);
  });

  it("puts warnings first and filters by severity", async () => {
    const all = await listInsights(rep, { severity: null }, NOW);
    const rank = { WARNING: 0, OPPORTUNITY: 1, INFO: 2 } as const;
    const order = all.items.map((i) => rank[i.severity]);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    const warnings = await listInsights(rep, parseInsightFilter({ severity: "warning" }), NOW);
    expect(warnings.items.length).toBe(all.counts.WARNING);
    expect(warnings.items.every((i) => i.severity === "WARNING")).toBe(true);
    expect(parseInsightFilter({ severity: "nonsense" })).toEqual({ severity: null });
  });

  it("a role that sees every account sees the insights about single accounts too", async () => {
    // Regression: an empty account filter (admins, managers, read-only) used to hide them all.
    const feed = await listInsights(readonly, { severity: null }, NOW);
    expect(feed.items.some((i) => i.accountId === accountId)).toBe(true);
  });

  it("an insight about one account is hidden from a rep who cannot see that account", async () => {
    const feed = await listInsights(stranger, { severity: null }, NOW);
    expect(feed.items.some((i) => i.accountId === accountId)).toBe(false);
    expect(feed.items.some((i) => i.type === "STALE_DEALS")).toBe(true);
  });

  it("running it again creates nothing new", async () => {
    const again = await refreshInsights(NOW);
    expect(again).toMatchObject({ created: 0, removed: 0 });
  });
});

describe("dismiss (TC-44)", () => {
  it("hides the insight, is audited, and stays dismissed after the next run", async () => {
    const before = await listInsights(rep, { severity: null }, NOW);
    const target = before.items.find((i) => i.accountId === accountId)!;
    await setInsightDismissed(rep, target.id, true);

    const after = await listInsights(rep, { severity: null }, NOW);
    expect(after.items.some((i) => i.id === target.id)).toBe(false);
    expect(after.counts.WARNING).toBe(before.counts.WARNING - 1);
    const audit = await db.auditLog.findFirst({
      where: { actorId: rep.id, entity: "Insight", entityId: target.id },
    });
    expect(audit).toMatchObject({ before: { dismissed: false }, after: { dismissed: true } });

    await refreshInsights(new Date(NOW.getTime() + 60_000));
    const row = await db.insight.findUniqueOrThrow({ where: { id: target.id } });
    expect(row.dismissed).toBe(true);
    expect(
      (await listInsights(rep, { severity: null }, NOW)).items.some((i) => i.id === target.id),
    ).toBe(false);
  });

  it("can be undone", async () => {
    const row = await db.insight.findFirstOrThrow({ where: { accountId } });
    await setInsightDismissed(rep, row.id, false);
    expect(
      (await listInsights(rep, { severity: null }, NOW)).items.some((i) => i.id === row.id),
    ).toBe(true);
  });

  it("is refused for a read-only role, and for an insight on an account the user cannot see", async () => {
    const row = await db.insight.findFirstOrThrow({ where: { accountId } });
    const code = async (p: Promise<unknown>) => {
      try {
        await p;
      } catch (e) {
        return e instanceof AppError ? e.code : "OTHER";
      }
      return "OK";
    };
    expect(await code(setInsightDismissed(readonly, row.id, true))).toBe("FORBIDDEN");
    expect(await code(setInsightDismissed(stranger, row.id, true))).toBe("NOT_FOUND");
    expect(await code(setInsightDismissed(rep, "missing", true))).toBe("NOT_FOUND");
  });

  it("an insight that is no longer true is removed", async () => {
    await db.account.update({ where: { id: accountId }, data: { lifecycle: "ACTIVE" } });
    await refreshInsights(NOW);
    expect(await db.insight.count({ where: { accountId, type: "AT_RISK_ACCOUNT" } })).toBe(0);
  });
});
