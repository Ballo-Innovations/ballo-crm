import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import type { Extraction } from "@/lib/extraction-client";
import type { WebSearch } from "@/modules/integrations/web/search";
import type { FetchResult } from "@/modules/integrations/web/types";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import type { ProspectExtraction } from "./ai/schemas";
import { runProspectorNow } from "./mutations";
import { getProspectorStatus } from "./queries";
import type { RunnerDeps } from "./runner";
import { defineSource } from "./sources/define";
import { source as prospecting } from "./sources/prospecting/index";
import { prospectProfile, runProspecting } from "./sources/prospecting/source";
import type { ProspectingConfig } from "./sources/prospecting/service";
import { sourceDefinition } from "./sources/registry";
import type { LeadSourceDefinition } from "./sources/types";

// E13-33 against a real database, from the ticket: a run suggests WEB leads with the page as
// evidence; a re-run adds no duplicates; the organisation's own customers and recent
// rejections filter it (and no one else's); with Brutus off a live run ends cleanly with no
// leads; only ADMIN and MANAGER may search; a plan without the source is refused. Mock mode
// reads the source's fixtures, so nothing touches the network.
const TAG = `prs${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const AT = new Date("2026-12-08T08:00:00.000Z");
const later = (minutes: number) => new Date(AT.getTime() + minutes * 60_000);

const mock: Partial<RunnerDeps> = {
  mode: () => "mock",
  search: (): WebSearch => async () => ({
    results: [],
    provider: "mock",
    cached: false,
    capped: false,
  }),
  fetch: async (): Promise<FetchResult> => ({ ok: false, reason: "NETWORK" }),
};

/** The real source with a live run whose search, fetch and Brutus are stand-ins. */
function liveDeps(read: Extraction<ProspectExtraction> | null): Partial<RunnerDeps> {
  const live = defineSource<ProspectingConfig>({
    ...(prospecting as unknown as LeadSourceDefinition<ProspectingConfig>),
    load: async () => ({
      run: (ctx) =>
        runProspecting(ctx, {
          liveSearch: () => true,
          read: async () => read,
          profile: (organisationId, c) => prospectProfile(organisationId, c),
        }),
    }),
  });
  return {
    definition: (key) => (key === "prospecting" ? live : sourceDefinition(key)),
    mode: () => "live",
    search: (): WebSearch => async () => ({
      results: [
        {
          title: "Chipata Grain Millers builds a new silo",
          url: `https://news.example.com/${TAG}/chipata`,
          snippet: "New silo",
          publishedAt: "2026-12-01",
        },
      ],
      provider: "brave",
      cached: false,
      capped: false,
    }),
    fetch: async (_org, url): Promise<FetchResult> => ({
      ok: true,
      page: {
        url,
        finalUrl: url,
        kind: "html",
        title: "Chipata Grain Millers builds a new silo",
        text: "Chipata Grain Millers is building a new silo and warehouse in Chipata.",
        contentHash: "x",
        httpStatus: 200,
        fetchedAt: AT,
      },
    }),
  };
}

let a: TestOrg;
let b: TestOrg;
let starter: TestOrg;
let admin: SessionUser;
let manager: SessionUser;
let rep: SessionUser;
let bAdmin: SessionUser;

async function healthProfile(org: TestOrg) {
  // The test organisation may already have the standard sectors.
  if (!(await org.db.sectorOption.findFirst({ where: { key: "EDUCATION_HEALTH" } })))
    await org.db.sectorOption.create({
      data: { key: "EDUCATION_HEALTH", name: "Education & health", order: 1 },
    });
  await org.db.leadProfile.create({
    data: {
      products: [],
      sectors: ["EDUCATION_HEALTH"],
      sizeBands: [],
      buyerRoles: ["Head of IT"],
      countries: ["Zambia"],
      regions: [],
      towns: ["Lusaka"],
      signals: ["new wing", "new clinic"],
      searchPhrases: [],
      keywords: [],
      excludedSectors: [],
      competitors: [],
      partners: [],
      exampleCustomers: [],
      origin: "MANUAL",
    },
  });
}

beforeAll(async () => {
  a = await createTestOrg(`${TAG}a`);
  b = await createTestOrg(`${TAG}b`);
  starter = await createTestOrg(`${TAG}s`);
  await db.organisation.update({ where: { id: starter.id }, data: { plan: "STARTER" } });
  admin = await a.user("admin", "ADMIN");
  manager = await a.user("manager", "MANAGER");
  rep = await a.user("rep", "REP");
  bAdmin = await b.user("admin", "ADMIN");
  await healthProfile(a);
  await healthProfile(b);
  // a's own customer, and a company a turned down last week: neither is suggested to a.
  await a.db.account.create({
    data: { name: "Lusaka East Medical Centre Ltd", sector: "EDUCATION_HEALTH", ownerId: admin.id },
  });
  await a.db.lead.create({
    data: {
      company: "Twaambo Schools Trust",
      contactName: "Someone",
      status: "REJECTED",
      rejectedReason: "Not a fit for what we sell",
    },
  });
  // b's customer is someone a has never met: it must not filter a's run.
  await b.db.account.create({
    data: { name: "Kalulu Private Hospital", sector: "EDUCATION_HEALTH", ownerId: bAdmin.id },
  });
});

afterAll(async () => {
  for (const org of [a, b, starter]) await org?.remove();
});

describe("runProspectorNow", () => {
  it("suggests the best-fitting companies as WEB leads with evidence and people", async () => {
    const run = await runProspectorNow(admin, {}, { now: AT, deps: mock });
    expect(run.status).toBe("OK");
    expect(run.found).toBe(5);
    expect(run.runId).toEqual(expect.any(String));

    const leads = await a.db.lead.findMany({
      where: { sourceKey: "prospecting" },
      include: { evidence: true },
      orderBy: { createdAt: "asc" },
    });
    expect(leads).toHaveLength(5);
    for (const lead of leads) {
      expect(lead.status).toBe("SUGGESTED");
      expect(lead.channel).toBe("WEB");
      expect(lead.campaign).toBe("AI prospector");
      expect(lead.evidence.length).toBeGreaterThan(0);
      expect(lead.evidence[0]!.url).toMatch(/^https:\/\/[a-z.]*example\.com\//);
    }
    const companies = leads.map((l) => l.company);
    expect(companies).toContain("Kalulu Private Hospital");
    const kalulu = leads.find((l) => l.company === "Kalulu Private Hospital")!;
    expect(kalulu.sector).toBe("EDUCATION_HEALTH");
    expect(JSON.stringify(kalulu.enrichment)).toContain("Joseph Tembo");
  });

  it("filters only the organisation's own customers and recent rejections", async () => {
    const companies = (
      await a.db.lead.findMany({ where: { sourceKey: "prospecting" }, select: { company: true } })
    ).map((l) => l.company);
    expect(companies).not.toContain("Lusaka East Medical Centre");
    expect(companies).not.toContain("Twaambo Schools Trust");
  });

  it("switches the source on, so it also runs on its schedule", async () => {
    const row = await a.db.leadSource.findFirst({ where: { key: "prospecting" } });
    expect(row?.enabled).toBe(true);
  });

  it("a re-run offers new companies, never a second copy", async () => {
    const before = await a.db.lead.count({ where: { sourceKey: "prospecting" } });
    const run = await runProspectorNow(manager, {}, { now: later(60), deps: mock });
    expect(run.status).toBe("OK");
    const leads = await a.db.lead.findMany({
      where: { sourceKey: "prospecting" },
      select: { company: true },
    });
    expect(leads.length).toBe(before + run.found);
    expect(new Set(leads.map((l) => l.company)).size).toBe(leads.length);
  });

  it("ends with nothing found once every fixture is used up", async () => {
    let run = await runProspectorNow(admin, {}, { now: later(120), deps: mock });
    while (run.found > 0) run = await runProspectorNow(admin, {}, { now: later(180), deps: mock });
    expect(run.status).toBe("OK");
    expect(run.found).toBe(0);
  });

  it("is ADMIN or MANAGER only", async () => {
    await expect(runProspectorNow(rep, {}, { now: AT, deps: mock })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });

  it("refuses unexpected input", async () => {
    await expect(
      runProspectorNow(admin, { key: "tenders" }, { now: AT, deps: mock }),
    ).rejects.toBeInstanceOf(AppError);
  });

  it("is refused on a plan without the source, with the plan it needs", async () => {
    const owner = await starter.user("admin", "ADMIN");
    await expect(runProspectorNow(owner, {}, { now: AT, deps: mock })).rejects.toMatchObject({
      code: "FORBIDDEN",
      message: expect.stringContaining("Growth"),
    });
  });

  it("another organisation's run is its own: b's customer does not filter a, a's leads stay in a", async () => {
    const run = await runProspectorNow(bAdmin, {}, { now: AT, deps: mock });
    expect(run.found).toBeGreaterThan(0);
    const bCompanies = (
      await b.db.lead.findMany({ where: { sourceKey: "prospecting" }, select: { company: true } })
    ).map((l) => l.company);
    expect(bCompanies).not.toContain("Kalulu Private Hospital");
    const aLeads = await a.db.lead.findMany({ select: { organisationId: true } });
    expect(aLeads.every((l) => l.organisationId === a.id)).toBe(true);
  });
});

describe("a live run", () => {
  it("with Brutus off ends cleanly with no leads", async () => {
    const org = await createTestOrg(`${TAG}l`);
    try {
      await healthProfile(org);
      const user = await org.user("admin", "ADMIN");
      const run = await runProspectorNow(user, {}, { now: AT, deps: liveDeps(null) });
      expect(run.status).toBe("OK");
      expect(run.found).toBe(0);
      const log = await org.db.leadSourceRun.findFirst({ where: { sourceKey: "prospecting" } });
      expect(log?.searches).toBeGreaterThan(0);
      expect(log?.fetches).toBeGreaterThan(0);
    } finally {
      await org.remove();
    }
  });

  it("turns a page Brutus read into a Suggested lead with the page as evidence", async () => {
    const org = await createTestOrg(`${TAG}r`);
    try {
      await healthProfile(org);
      const user = await org.user("admin", "ADMIN");
      const read: Extraction<ProspectExtraction> = {
        values: {
          companyName: "Chipata Grain Millers",
          happening: "building a new silo and warehouse",
          town: "Chipata",
          contactName: "Agnes Tembo",
          contactRole: "Director",
        },
        fields: {
          happening: { value: "building a new silo and warehouse", quote: "building a new silo" },
        },
        dropped: [],
      };
      const run = await runProspectorNow(user, {}, { now: AT, deps: liveDeps(read) });
      expect(run.found).toBe(1);
      const lead = await org.db.lead.findFirstOrThrow({
        where: { sourceKey: "prospecting" },
        include: { evidence: true },
      });
      expect(lead.company).toBe("Chipata Grain Millers");
      expect(lead.contactName).toBe("Agnes Tembo");
      expect(lead.status).toBe("SUGGESTED");
      expect(lead.evidence[0]?.url).toBe(`https://news.example.com/${TAG}/chipata`);
      expect(lead.evidence[0]?.snippet).toBe("building a new silo");
    } finally {
      await org.remove();
    }
  });
});

describe("getProspectorStatus", () => {
  it("reports the schedule, the last run and the profile in words", async () => {
    const status = await getProspectorStatus(rep);
    expect(status.built).toBe(true);
    expect(status.enabled).toBe(true);
    expect(status.blocked).toBeNull();
    expect(status.schedule).toBe("Every week");
    expect(status.lastRunAt).toBeInstanceOf(Date);
    expect(status.lastFound).toBe(0);
    expect(status.profileReady).toBe(true);
    expect(status.profileSummary.sectors).toEqual(["Education & health"]);
    expect(status.profileSummary.places).toEqual(["Lusaka"]);
    expect(status.profileSummary.signals).toEqual(["new wing", "new clinic"]);
  });

  it("before any run, and on a plan without the source", async () => {
    const owner = await starter.user("viewer", "ADMIN");
    const status = await getProspectorStatus(owner);
    expect(status.lastFound).toBeNull();
    expect(status.lastRunAt).toBeNull();
    expect(status.blocked).toBe("NEEDS_UPGRADE");
    expect(status.profileReady).toBe(false);
  });
});
