import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";

import { POST as runPost } from "@/app/api/v1/admin/lead-sources/[key]/run/route";
import { hashApiKey } from "@/lib/api-key";
import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import type { WebSearch } from "@/modules/integrations/web/search";
import type { FetchResult } from "@/modules/integrations/web/types";
import { createOrganisation } from "@/modules/organisations/mutations";
import type { IntakeItem } from "@/modules/pipeline/intake/types";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { runLeadSourceNow } from "./mutations";
import { ensureLeadSources, runSource, type RunnerDeps } from "./runner";
import { leadSourceTick } from "./scheduler";
import { sourceTemplates } from "./service";
import { defineSource } from "./sources/define";
import { SOURCE_KEYS, sourceDefinition } from "./sources/registry";
import type { AnySourceDefinition, SourceContext } from "./sources/types";

// E13-04: runSource, the scheduler tick and the run-now route, against a real database. The
// sources here are test definitions handed in through `deps`; in mock mode they read their
// fixtures, so nothing touches the network.
const TAG = `lsr${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const AT = new Date("2026-12-03T08:00:00.000Z");
const later = (minutes: number) => new Date(AT.getTime() + minutes * 60_000);

/** Fixture items: two signals with evidence and no reference of their own. */
const FIXTURE: IntakeItem[] = [
  {
    channel: "WEB",
    company: `${TAG} Chipata Grain Millers`,
    evidence: [{ url: `https://news.example.zm/${TAG}/1`, snippet: "New mill", kind: "ARTICLE" }],
    confidence: 90,
  },
  {
    channel: "WEB",
    company: `${TAG} Solwezi Copper Haulage`,
    evidence: [{ url: `https://news.example.zm/${TAG}/2`, snippet: "Fleet", kind: "ARTICLE" }],
    confidence: 90,
  },
];

function testSource(
  key: string,
  run: (ctx: SourceContext<{ query: string }>) => Promise<readonly IntakeItem[]>,
  over: Partial<AnySourceDefinition> = {},
): AnySourceDefinition {
  return defineSource<{ query: string }>({
    key,
    label: key,
    channel: "WEB",
    mode: "poll",
    ticket: "E13-04",
    reviewFirst: false,
    plan: "GROWTH",
    defaultIntervalMinutes: 60,
    built: true,
    configSchema: z.object({ query: z.string().default("fibre") }),
    defaultConfig: { query: "fibre" },
    fixtures: { items: FIXTURE },
    load: async () => ({ run }),
    ...(over as object),
  });
}

/** Reads its fixtures in mock mode, after one search and one fetch. */
const good = testSource(`${TAG}-good`, async (ctx) => {
  await ctx.search(ctx.config.query);
  await ctx.fetch("https://example.zm/");
  ctx.usage.aiCalls += 1;
  return ctx.mode === "mock" ? (ctx.fixtures.items as IntakeItem[]) : [];
});
const broken = testSource(`${TAG}-broken`, async () => {
  throw new Error("Provider is down");
});
const strict = testSource(`${TAG}-strict`, async () => [], {
  configSchema: z.looseObject({}).refine(() => false, "Add a keyword."),
});
const webhook = testSource(`${TAG}-hook`, async () => [], { mode: "webhook" });
const stub = testSource(`${TAG}-stub`, async () => [], { built: false, load: undefined });
const TEST_SOURCES = [good, broken, strict, webhook, stub];

const deps: Partial<RunnerDeps> = {
  definition: (key) => TEST_SOURCES.find((s) => s.key === key) ?? sourceDefinition(key),
  mode: () => "mock",
  search: (): WebSearch => async () => {
    return { results: [], provider: "mock", cached: false, capped: false };
  },
  fetch: async (): Promise<FetchResult> => {
    return { ok: false, reason: "NETWORK" };
  },
};

let a: TestOrg;
let b: TestOrg;
let suspended: TestOrg;
let admin: SessionUser;
let rep: SessionUser;
const made: string[] = [];

async function addRows(org: TestOrg, enabled = true) {
  await ensureLeadSources(org.db);
  for (const s of TEST_SOURCES) {
    await org.db.leadSource.create({ data: { key: s.key, enabled } });
  }
}

beforeAll(async () => {
  a = await createTestOrg(`${TAG}a`);
  b = await createTestOrg(`${TAG}b`);
  suspended = await createTestOrg(`${TAG}s`);
  admin = await a.user("admin", "ADMIN");
  rep = await a.user("rep", "REP");
  await addRows(a);
  await addRows(b);
  await addRows(suspended);
  await db.organisation.update({ where: { id: suspended.id }, data: { status: "SUSPENDED" } });
});

afterAll(async () => {
  await db.organisation.deleteMany({ where: { id: { in: made } } });
  for (const org of [a, b, suspended]) await org?.remove();
});

describe("LeadSource rows", () => {
  it("a new organisation gets one row per source from its template", async () => {
    const org = await createOrganisation(rep, { company: `${TAG} New Venture` }, new Date());
    made.push(org.id);
    const rows = await db.leadSource.findMany({
      where: { organisationId: org.id },
      orderBy: { key: "asc" },
    });
    expect(rows.map((r) => r.key)).toEqual([...SOURCE_KEYS].sort());
    const on = rows.filter((r) => r.enabled).map((r) => r.key);
    // The template's rule (built webhook sources on, the rest off), which grows as each source
    // ticket ships; the E9-09 channels are always among them.
    const templateOn = sourceTemplates()
      .filter((t) => t.enabled)
      .map((t) => t.key);
    expect(on.sort()).toEqual(templateOn.sort());
    expect(on).toEqual(expect.arrayContaining(["api", "email", "sms", "web-form"]));
  });

  it("filling missing rows leaves existing settings alone", async () => {
    await a.db.leadSource.updateMany({ where: { key: "tenders" }, data: { threshold: 55 } });
    expect(await ensureLeadSources(a.db)).toBe(0);
    const row = await a.db.leadSource.findFirstOrThrow({ where: { key: "tenders" } });
    expect(row.threshold).toBe(55);
  });
});

describe("runSource", () => {
  it("runs a source, passes its items through ingestLead and records the run", async () => {
    const out = await runSource(a.id, good.key, { now: AT, deps });
    expect(out).toMatchObject({
      status: "OK",
      fetched: 2,
      created: 2,
      searches: 1,
      fetches: 1,
      aiCalls: 1,
      error: null,
    });
    const run = await a.db.leadSourceRun.findUniqueOrThrow({ where: { id: out.runId! } });
    expect(run).toMatchObject({
      sourceKey: good.key,
      status: "OK",
      fetched: 2,
      created: 2,
      searches: 1,
      fetches: 1,
      aiCalls: 1,
    });
    expect(run.finishedAt).not.toBeNull();
    const leads = await a.db.lead.findMany({ where: { sourceKey: good.key } });
    expect(leads).toHaveLength(2);
    const row = await a.db.leadSource.findFirstOrThrow({ where: { key: good.key } });
    expect(row).toMatchObject({ lastRunAt: AT, lastStatus: "OK" });
  });

  it("running it twice creates no second lead", async () => {
    const out = await runSource(a.id, good.key, { now: later(61), deps });
    expect(out).toMatchObject({ status: "OK", fetched: 2, created: 0, duplicate: 2 });
    expect(await a.db.lead.count({ where: { sourceKey: good.key } })).toBe(2);
  });

  it("records a failing source as FAILED with its error, and does not throw", async () => {
    const out = await runSource(a.id, broken.key, { now: AT, deps });
    expect(out).toMatchObject({ status: "FAILED", error: "Provider is down" });
    const run = await a.db.leadSourceRun.findUniqueOrThrow({ where: { id: out.runId! } });
    expect(run).toMatchObject({ status: "FAILED", error: "Provider is down" });
  });

  it("refuses settings its schema does not accept", async () => {
    const out = await runSource(a.id, strict.key, { now: AT, deps });
    expect(out.status).toBe("FAILED");
    expect(out.error).toContain("Add a keyword.");
  });

  it("skips a disabled source and says why", async () => {
    await a.db.leadSource.updateMany({ where: { key: good.key }, data: { enabled: false } });
    const out = await runSource(a.id, good.key, { now: AT, deps });
    await a.db.leadSource.updateMany({ where: { key: good.key }, data: { enabled: true } });
    expect(out).toMatchObject({ status: "SKIPPED", skipped: "DISABLED" });
    const run = await a.db.leadSourceRun.findUniqueOrThrow({ where: { id: out.runId! } });
    expect(run).toMatchObject({ status: "SKIPPED", error: "This source is switched off." });
  });

  it("skips a source that is not built, a webhook source and an unknown key", async () => {
    expect(await runSource(a.id, stub.key, { now: AT, deps })).toMatchObject({
      status: "SKIPPED",
      skipped: "NOT_BUILT",
    });
    await a.db.leadSource.updateMany({ where: { key: "tenders" }, data: { enabled: true } });
    expect(await runSource(a.id, "tenders", { now: AT, deps })).toMatchObject({
      status: "SKIPPED",
      skipped: "NOT_BUILT",
    });
    expect(await runSource(a.id, webhook.key, { now: AT, deps })).toMatchObject({
      status: "SKIPPED",
      skipped: "WEBHOOK",
    });
    expect(await runSource(a.id, "no-such-source", { now: AT, deps })).toMatchObject({
      status: "SKIPPED",
      skipped: "UNKNOWN",
      runId: null,
    });
  });

  it("does not run a source the plan does not include, and shows it needs an upgrade", async () => {
    await db.organisation.update({ where: { id: b.id }, data: { plan: "STARTER" } });
    const out = await runSource(b.id, good.key, { now: AT, deps });
    await db.organisation.update({ where: { id: b.id }, data: { plan: "ENTERPRISE" } });
    expect(out).toMatchObject({
      status: "SKIPPED",
      skipped: "NEEDS_UPGRADE",
      error: "This source needs the Growth plan.",
    });
    const row = await b.db.leadSource.findFirstOrThrow({ where: { key: good.key } });
    expect(row.lastStatus).toBe("NEEDS_UPGRADE");
    expect(await b.db.lead.count({ where: { sourceKey: good.key } })).toBe(0);
  });

  it("never throws, even for an organisation that does not exist", async () => {
    const out = await runSource(`${TAG}-missing`, good.key, { now: AT, deps });
    expect(out.status).toBe("FAILED");
    expect(out.runId).toBeNull();
  });
});

describe("leadSourceTick", () => {
  const only = () => ({ deps, organisationIds: [a.id, b.id, suspended.id] });

  it("runs every due source of every active organisation; one failure stops nothing", async () => {
    const before = await b.db.lead.count({ where: { sourceKey: good.key } });
    const out = await leadSourceTick(later(200), only());
    if (out === "locked") throw new Error("lock held");
    const name = new Map([
      [good.key, "good"],
      [broken.key, "broken"],
      [strict.key, "strict"],
    ]);
    // Only this test's own sources: a built source that is on by default (meta-lead-ads retries
    // its pending ids on a schedule, E13-12) runs as well and is tested in its own folder.
    const ran = out.runs
      .filter((r) => name.has(r.key))
      .map((r) => `${name.get(r.key)}:${r.status}`);
    // Organisation a and b each: good OK, broken FAILED, strict FAILED. Nothing in suspended.
    expect(ran.sort()).toEqual(
      [
        "broken:FAILED",
        "broken:FAILED",
        "good:OK",
        "good:OK",
        "strict:FAILED",
        "strict:FAILED",
      ].sort(),
    );
    expect(out.failedOrganisations).toEqual([]);
    expect(await b.db.lead.count({ where: { sourceKey: good.key } })).toBe(before + 2);
    expect(await suspended.db.leadSourceRun.count()).toBe(0);
  });

  it("does not run a source again before its interval has passed", async () => {
    const out = await leadSourceTick(later(230), only());
    if (out === "locked") throw new Error("lock held");
    const mine = new Set([good.key, broken.key, strict.key]);
    expect(out.runs.filter((r) => mine.has(r.key))).toEqual([]);
  });

  it("marks switched-on sources the plan does not include as needing an upgrade", async () => {
    await db.organisation.update({ where: { id: b.id }, data: { plan: "STARTER" } });
    await b.db.leadSource.updateMany({ where: { key: good.key }, data: { lastStatus: "OK" } });
    const out = await leadSourceTick(later(600), { ...only(), organisationIds: [b.id] });
    await db.organisation.update({ where: { id: b.id }, data: { plan: "ENTERPRISE" } });
    if (out === "locked") throw new Error("lock held");
    expect(out.runs).toEqual([]);
    const row = await b.db.leadSource.findFirstOrThrow({ where: { key: good.key } });
    expect(row.lastStatus).toBe("NEEDS_UPGRADE");
  });
});

describe("run now", () => {
  it("lets an admin run a source in their organisation, audited", async () => {
    const out = await runLeadSourceNow(admin, { key: good.key }, { now: later(1000), deps });
    expect(out).toMatchObject({ status: "OK", fetched: 2, duplicate: 2 });
    const run = await a.db.leadSourceRun.findUniqueOrThrow({ where: { id: out.runId! } });
    expect(run.triggeredById).toBe(admin.id);
    const audit = await a.db.auditLog.findFirst({
      where: { entity: "LeadSource", entityId: good.key, actorId: admin.id },
    });
    expect(audit).not.toBeNull();
  });

  it("refuses a non-admin and an unknown key", async () => {
    await expect(runLeadSourceNow(rep, { key: good.key }, { deps })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    const err = await runLeadSourceNow(admin, { key: "no-such-source" }, { deps }).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).code).toBe("NOT_FOUND");
  });

  it("POST /admin/lead-sources/{key}/run acts in the API key's organisation", async () => {
    const KEY = `ballo_${TAG}_runnowkey0123456789abcdef`;
    await a.db.apiKey.create({ data: { userId: admin.id, name: "Ops", hash: hashApiKey(KEY) } });
    const call = (key: string, bearer = KEY) =>
      runPost(
        new Request(`http://localhost/api/v1/admin/lead-sources/${key}/run`, {
          method: "POST",
          headers: { authorization: `Bearer ${bearer}` },
        }),
        { params: Promise.resolve({ key }) },
      );
    const before = await b.db.leadSourceRun.count();
    const res = await call("tenders");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: { status: string; skipped: string; runId: string } };
    expect(body.data).toMatchObject({ status: "SKIPPED", skipped: "NOT_BUILT" });
    expect(await a.db.leadSourceRun.count({ where: { id: body.data.runId } })).toBe(1);
    expect(await b.db.leadSourceRun.count()).toBe(before);
    expect((await call("no-such-source")).status).toBe(404);
    expect((await call("tenders", "ballo_wrong")).status).toBe(401);
  });
});
