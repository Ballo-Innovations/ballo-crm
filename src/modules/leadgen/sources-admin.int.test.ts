import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { updateLeadSource } from "./mutations";
import { getLeadSourcesView, listSourceRuns } from "./queries";
import { ensureLeadSources } from "./runner";
import { SOURCES } from "./sources/registry";

// E13-09: Settings, Lead sources against a real database. Every registered source is listed
// with its status, last run and counts for the last run and 30 days; an admin turns a source on
// and off and sets its threshold, each change audited; wrong values come back per field; a
// source not built or not in the plan cannot be turned on; no secret is ever returned; other
// roles are refused.
const TAG = `lsa${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const AT = new Date("2026-12-03T08:00:00.000Z");

let org: TestOrg;
let admin: SessionUser;
let manager: SessionUser;

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    return (e as { code?: string }).code ?? "THROWN";
  }
  return "NO_ERROR";
}

beforeAll(async () => {
  org = await createTestOrg(TAG);
  admin = await org.user("admin", "ADMIN");
  manager = await org.user("manager", "MANAGER");
  await ensureLeadSources(org.db);
  const api = await org.db.leadSource.update({
    where: { organisationId_key: { organisationId: org.id, key: "api" } },
    data: { secret: `${TAG}-very-secret`, lastStatus: "FAILED", lastRunAt: AT },
  });
  const run = (over: object) =>
    org.db.leadSourceRun.create({
      data: { sourceId: api.id, sourceKey: "api", startedAt: AT, finishedAt: AT, ...over },
    });
  await run({ status: "OK", created: 2, suggested: 1, fetched: 4, searches: 3, fetches: 5 });
  await run({
    status: "FAILED",
    error: "The provider refused the key.",
    startedAt: new Date(AT.getTime() + 60_000),
    triggeredById: admin.id,
  });
  // Older than 30 days: not in the 30-day counts.
  await run({ status: "OK", created: 9, startedAt: new Date(AT.getTime() - 40 * 86_400_000) });
});

afterAll(async () => {
  await org?.remove();
  await db.$disconnect();
});

describe("the list", () => {
  it("has every registered source in registry order, with its status", async () => {
    const view = await getLeadSourcesView(admin, { now: AT });
    expect(view.sources.map((s) => s.key)).toEqual(SOURCES.map((s) => s.key));
    const by = new Map(view.sources.map((s) => [s.key, s]));
    expect(by.get("web-form")?.status).toBe("ON");
    // A source whose ticket has not shipped yet (WhatsApp was the example until E13-10 built it).
    expect(by.get("meta-comments")?.status).toBe("NOT_BUILT");
    expect(by.get("api")?.status).toBe("FAILING");
    expect(by.get("whatsapp")?.provider).toBe("WHATSAPP");
  });

  it("shows the last run and the counts for 30 days, with the run's error", async () => {
    const api = (await getLeadSourcesView(admin, { now: AT })).sources.find(
      (s) => s.key === "api",
    )!;
    expect(api.lastRun).toMatchObject({ status: "FAILED", error: "The provider refused the key." });
    expect(api.last30).toMatchObject({ runs: 2, failed: 1, created: 2, suggested: 1, fetched: 4 });
    expect(api.setup?.callbackUrl).toMatch(/\/api\/v1\/leads\/intake$/);
  });

  it("shows the plan's allowance and this day's and month's use", async () => {
    const view = await getLeadSourcesView(admin, { now: new Date(AT.getTime() + 3_600_000) });
    expect(view.plan).toBe("ENTERPRISE");
    expect(view.allowance).toEqual({ searches: 300, fetches: 3000, aiCalls: 3000 });
    expect(view.today).toEqual({ searches: 3, fetches: 5, aiCalls: 0, runs: 2 });
    expect(view.month.runs).toBe(2);
  });

  it("never returns a secret", async () => {
    const view = await getLeadSourcesView(admin, { now: AT });
    expect(JSON.stringify(view)).not.toContain(`${TAG}-very-secret`);
    expect(JSON.stringify(await listSourceRuns(admin, "api"))).not.toContain("very-secret");
  });

  it("lists a source's run history newest first, with who ran it", async () => {
    const runs = await listSourceRuns(admin, "api");
    expect(runs.map((r) => r.status)).toEqual(["FAILED", "OK", "OK"]);
    expect(runs[0]).toMatchObject({ triggeredBy: `${TAG} admin` });
  });

  it("is refused to anyone but an admin", async () => {
    expect(await code(getLeadSourcesView(manager))).toBe("FORBIDDEN");
    expect(await code(listSourceRuns(manager, "api"))).toBe("FORBIDDEN");
    expect(await code(updateLeadSource(manager, "web-form", { enabled: false }))).toBe("FORBIDDEN");
  });
});

describe("changes", () => {
  it("turns a source off and on again, each change audited", async () => {
    await updateLeadSource(admin, "web-form", { enabled: false });
    let view = await getLeadSourcesView(admin, { now: AT });
    expect(view.sources.find((s) => s.key === "web-form")?.status).toBe("OFF");
    await updateLeadSource(admin, "web-form", { enabled: true });
    view = await getLeadSourcesView(admin, { now: AT });
    expect(view.sources.find((s) => s.key === "web-form")?.status).toBe("ON");
    expect(
      await org.db.auditLog.count({ where: { entity: "LeadSource", entityId: "web-form" } }),
    ).toBe(2);
  });

  it("sets the threshold, and refuses a wrong value with a field error", async () => {
    await updateLeadSource(admin, "email", { threshold: "55" });
    const row = await org.db.leadSource.findFirstOrThrow({ where: { key: "email" } });
    expect(row.threshold).toBe(55);
    await expect(updateLeadSource(admin, "email", { threshold: "150" })).rejects.toMatchObject({
      code: "VALIDATION",
      fields: { threshold: "Enter a threshold from 0 to 100." },
    });
  });

  it("refuses an interval on a webhook source", async () => {
    await expect(updateLeadSource(admin, "email", { intervalMinutes: 60 })).rejects.toMatchObject({
      code: "VALIDATION",
      fields: { intervalMinutes: expect.any(String) },
    });
  });

  it("cannot turn on a source that is not built, or one the plan does not include", async () => {
    expect(await code(updateLeadSource(admin, "meta-comments", { enabled: true }))).toBe(
      "CONFLICT",
    );
    await db.organisation.update({ where: { id: org.id }, data: { plan: "STARTER" } });
    try {
      expect(await code(updateLeadSource(admin, "api", { enabled: true }))).toBe("FORBIDDEN");
      const view = await getLeadSourcesView(admin, { now: AT });
      const api = view.sources.find((s) => s.key === "api")!;
      expect(api).toMatchObject({ status: "NEEDS_UPGRADE", planNeeded: "Growth" });
    } finally {
      await db.organisation.update({ where: { id: org.id }, data: { plan: "ENTERPRISE" } });
    }
  });

  it("answers NOT_FOUND for a key the engine does not know", async () => {
    expect(await code(updateLeadSource(admin, "no-such-source", { enabled: true }))).toBe(
      "NOT_FOUND",
    );
  });
});
