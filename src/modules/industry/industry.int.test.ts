import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { getOrganisationLocale } from "@/lib/organisation";
import type { AppError } from "@/lib/errors";
import { getMainStageConfig, getPipelines, getStageConfig } from "@/modules/pipeline/queries";
import { stagesOfPipeline } from "@/modules/pipeline/service";
import { listSectorOptions } from "@/modules/sectors/queries";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import type { Transport } from "@/lib/narrative-client";

import {
  applyIndustryDraft,
  applyIndustryPack,
  draftIndustryProfile,
  saveIndustrySettings,
} from "./mutations";
import { organisationScoringProfile, recomputeOpportunity } from "@/modules/intelligence/mutations";
import type { ScoreExplanation } from "@/modules/intelligence/types";

import { KIT_PARTS, kitFor } from "./kits";
import { packFor } from "./service";
import { featureEnabled, getIndustrySettings, getIndustryView } from "./queries";

// E20-07: an admin picks an industry pack, changes words and switches features off; the change
// is audited and only ever reaches its own organisation (E20, ADR-007).
const TAG = `ind${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

let a: TestOrg;
let b: TestOrg;
let adminA: SessionUser;
let repA: SessionUser;
let adminB: SessionUser;

const caught = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (err) {
    return err as AppError;
  }
  throw new Error("expected the call to fail");
};

beforeAll(async () => {
  a = await createTestOrg(`${TAG}a`);
  b = await createTestOrg(`${TAG}b`);
  adminA = await a.user("admin", "ADMIN");
  repA = await a.user("rep", "REP", "team-a");
  adminB = await b.user("admin", "ADMIN");
});

afterAll(async () => {
  await a?.remove();
  await b?.remove();
});

describe("industry settings (E20-07)", () => {
  it("starts every organisation on the B2B words with nothing switched off", async () => {
    const view = await getIndustryView(a.id);
    expect(view.pack).toBe("b2b");
    expect(view.vocabulary.nouns.account.one).toBe("Account");
    expect(view.disabledFeatures).toEqual([]);
  });

  it("saves a pack, own words and switched-off features, audited", async () => {
    await saveIndustrySettings(adminA, {
      pack: "church",
      vocabulary: { nouns: { lead: { one: "Guest", many: "Guests" } } },
      disabledFeatures: ["contracts", "quotes"],
      serves: "BOTH",
    });
    const view = await getIndustryView(a.id);
    expect(view.serves).toBe("BOTH");
    expect(view.pack).toBe("church");
    expect(view.vocabulary.nouns.lead).toEqual({ one: "Guest", many: "Guests" });
    expect(view.vocabulary.nouns.account.one).toBe("Household");
    expect(view.disabledFeatures).toEqual(["contracts", "quotes"]);
    expect(await featureEnabled(a.id, "contracts")).toBe(false);
    expect(await featureEnabled(a.id, "forecast")).toBe(true);

    const audit = await db.auditLog.findFirst({
      where: { organisationId: a.id, entity: "Organisation", actorId: adminA.id },
      orderBy: { at: "desc" },
    });
    expect(JSON.stringify(audit?.after)).toContain('"pack":"church"');
  });

  it("never reaches another organisation", async () => {
    const other = await getIndustryView(b.id);
    expect(other.pack).toBe("b2b");
    expect(other.vocabulary.nouns.lead.one).toBe("Lead");
    expect(other.disabledFeatures).toEqual([]);
    expect(await featureEnabled(b.id, "contracts")).toBe(true);
  });

  it("refuses a non-admin, an unknown pack and a bad word, changing nothing", async () => {
    expect((await caught(saveIndustrySettings(repA, { pack: "b2b" }))).code).toBe("FORBIDDEN");
    expect((await caught(saveIndustrySettings(adminA, { pack: "pirates" }))).code).toBe(
      "VALIDATION",
    );
    expect(
      (
        await caught(
          saveIndustrySettings(adminA, {
            pack: "b2b",
            vocabulary: { nouns: { lead: { one: "<b>x</b>" } } },
          }),
        )
      ).code,
    ).toBe("VALIDATION");
    expect((await getIndustrySettings(a.id)).pack).toBe("church");
  });

  it("applies the pack's stages and sectors only when asked, and only to its organisation", async () => {
    await applyIndustryPack(adminA, { pack: "church", stages: true, sectors: true });
    const stages = await getStageConfig(a.db);
    expect(stages.map((s) => s.name)).toEqual([
      "First visit",
      "Welcome call",
      "Small group",
      "Membership class",
      "Became a member",
      "Moved on",
    ]);
    const sectors = (await listSectorOptions(a.db)).map((s) => s.name);
    expect(sectors).toContain("Youth");
    expect((await listSectorOptions(b.db)).map((s) => s.name)).not.toContain("Youth");

    const otherStages = (await getStageConfig(b.db)).map((s) => s.name);
    expect(otherStages).toContain("Qualify");
    // Applying again changes nothing: the stages keep their keys.
    const keys = stages.map((s) => s.stage);
    await applyIndustryPack(adminA, { pack: "church", stages: true });
    expect((await getStageConfig(a.db)).map((s) => s.stage)).toEqual(keys);
  });

  it("refuses to apply nothing, and refuses a member who is not an admin", async () => {
    expect((await caught(applyIndustryPack(adminA, { pack: "church" }))).code).toBe("VALIDATION");
    expect((await caught(applyIndustryPack(repA, { pack: "church", stages: true }))).code).toBe(
      "FORBIDDEN",
    );
    expect((await caught(applyIndustryPack(adminB, { pack: "nope", stages: true }))).code).toBe(
      "VALIDATION",
    );
  });
});

describe("set up again with Brutus (E20-14)", () => {
  const env = { url: "https://brutus.test", apiKey: "test-key" };
  const lawFirm = {
    stages: [
      { name: "Enquiry", probability: 10 },
      { name: "Conflict check", probability: 30 },
      { name: "Engagement letter sent", probability: 70 },
    ],
    sectors: ["Corporate", "Family law", "Litigation"],
    products: [],
    profile: {
      base: "services",
      kind: "Law firm",
      nouns: {
        account: { one: "Client", many: "Clients" },
        deal: { one: "Matter", many: "Matters" },
      },
      off: ["competitors", "quotes"],
    },
  };
  const brutus: Transport = async () => ({
    status: 200,
    body: { success: true, data: { text: JSON.stringify(lawFirm) }, metadata: { model: "fake" } },
  });
  const down: Transport = async () => {
    throw new Error("down");
  };

  it("drafts words, features, stages and sectors without changing anything", async () => {
    const before = await getIndustryView(b.id);
    const draft = await draftIndustryProfile(
      adminB,
      { description: "A law firm in Lusaka serving companies and families" },
      { env, transport: brutus, warn: () => {} },
    );
    expect(draft.source).toBe("ai");
    expect(draft.profile.pack).toBe("services");
    expect(draft.profile.vocabulary.kind).toBe("Law firm");
    expect(draft.profile.vocabulary.nouns?.deal?.one).toBe("Matter");
    expect(draft.stages.map((s) => s.name)).toContain("Conflict check");
    expect(draft.sectors).toContain("Family law");
    expect(await getIndustryView(b.id)).toEqual(before);
  });

  it("gives the matched pack when Brutus is down, and never throws", async () => {
    const draft = await draftIndustryProfile(
      adminB,
      { description: "A primary school with pupils, parents and admissions" },
      { env, transport: down, warn: () => {} },
    );
    expect(draft.source).toBe("template");
    expect(draft.profile.pack).toBe("school");
  });

  it("applies the drafted stages and sectors only when asked, admin only", async () => {
    expect(
      (await caught(applyIndustryDraft(repA, { sectors: ["Corporate", "Family law", "Tax"] })))
        .code,
    ).toBe("FORBIDDEN");
    expect((await caught(applyIndustryDraft(adminB, {}))).code).toBe("VALIDATION");
    await applyIndustryDraft(adminB, { sectors: ["Corporate", "Family law", "Tax"] });
    expect((await listSectorOptions(b.db)).map((s) => s.name)).toContain("Family law");
    expect((await listSectorOptions(a.db)).map((s) => s.name)).not.toContain("Family law");
  });

  it("refuses a description that is too short, and a member who is not an admin", async () => {
    expect((await caught(draftIndustryProfile(adminB, { description: "law" }))).code).toBe(
      "VALIDATION",
    );
    expect(
      (await caught(draftIndustryProfile(repA, { description: "A law firm serving companies" })))
        .code,
    ).toBe("FORBIDDEN");
  });
});

describe("what a deal counts, stored (E21-02)", () => {
  it("saves a count unit, keeps it when not sent, and clears it back to money", async () => {
    const c = await createTestOrg(`${TAG}c`);
    try {
      const admin = await c.user("admin", "ADMIN");
      const unit = async () => (await getOrganisationLocale(c.id)).unit;
      await saveIndustrySettings(admin, {
        pack: "church",
        goalUnit: { one: "Member", many: "Members" },
      });
      expect(await unit()).toEqual({ one: "Member", many: "Members" });
      expect((await getIndustrySettings(c.id)).goalUnit).toEqual({
        one: "Member",
        many: "Members",
      });
      await saveIndustrySettings(admin, { pack: "church" });
      expect(await unit()).toEqual({ one: "Member", many: "Members" });
      await saveIndustrySettings(admin, { pack: "church", goalUnit: null });
      expect(await unit()).toBeUndefined();
      const err = await caught(
        saveIndustrySettings(admin, { pack: "church", goalUnit: { one: "<b>", many: "x" } }),
      );
      expect(err.code).toBe("VALIDATION");
    } finally {
      await c.remove();
    }
  });
});

describe("a pack's kit (E22-06)", () => {
  const ALL = ["recordTypes", "customFields", "pipelines", "rules", "templates", "reports"];
  const kit = kitFor("insurance");

  it("adds every part asked for, through each module's own write", async () => {
    const res = await applyIndustryPack(adminB, { pack: "insurance", kit: ALL });
    expect(res.stages).toBe(false);
    expect(res.sectors).toBe(false);
    for (const part of KIT_PARTS) {
      expect(res.kit[part], part).toEqual({
        added: kit[part].length,
        skipped: 0,
        limited: false,
      });
    }

    const types = await b.db.recordType.findMany({ orderBy: { order: "asc" } });
    expect(types.map((t) => t.nameMany)).toEqual(["Policies", "Claims"]);
    expect(types[0]!.links).toEqual(["account", "contact", "deal"]);

    const fields = await b.db.customFieldDef.findMany();
    expect(fields.map((f) => f.label).sort()).toEqual(kit.customFields.map((f) => f.label).sort());

    const pipelines = await getPipelines(b.db);
    const renewals = pipelines.find((p) => p.name === "Renewals");
    expect(renewals).toMatchObject({ wonName: "Renewed", lostName: "Lapsed" });
    const own = stagesOfPipeline(await getStageConfig(b.db), renewals!.key, renewals);
    expect(own.map((s) => s.name)).toEqual([
      "Renewal notice sent",
      "Terms reviewed",
      "Premium agreed",
      "Renewed",
      "Lapsed",
    ]);
    // The main pipeline's stages were not asked for, so they are as they were.
    expect((await getMainStageConfig(b.db)).map((s) => s.name)).toContain("Qualify");

    const rules = await b.db.automationRule.findMany();
    expect(rules.map((r) => r.name).sort()).toEqual(kit.rules.map((r) => r.name).sort());
    expect(rules.every((r) => !r.enabled)).toBe(true);

    const templates = await b.db.messageTemplate.findMany();
    expect(templates.map((t) => t.name).sort()).toEqual(kit.templates.map((t) => t.name).sort());

    const reports = await b.db.savedReport.findMany();
    expect(reports.map((r) => r.name).sort()).toEqual(kit.reports.map((r) => r.name).sort());
    expect(reports.every((r) => r.shared && r.ownerId === adminB.id)).toBe(true);

    const audited = await b.db.auditLog.count({
      where: { entity: "RecordType", action: "CREATE", actorId: adminB.id },
    });
    expect(audited).toBe(2);
  });

  it("applied again, leaves what is there and adds nothing twice", async () => {
    const res = await applyIndustryPack(adminB, { pack: "insurance", kit: ALL });
    for (const part of KIT_PARTS) {
      expect(res.kit[part], part).toEqual({
        added: 0,
        skipped: kit[part].length,
        limited: false,
      });
    }
    expect(await b.db.recordType.count()).toBe(2);
    expect(await b.db.customFieldDef.count()).toBe(kit.customFields.length);
    expect(await getPipelines(b.db)).toHaveLength(2);
    expect(await b.db.automationRule.count()).toBe(kit.rules.length);
    expect(await b.db.messageTemplate.count()).toBe(kit.templates.length);
    expect(await b.db.savedReport.count()).toBe(kit.reports.length);
  });

  it("adds only the parts asked for", async () => {
    const res = await applyIndustryPack(adminA, { pack: "logistics", kit: ["recordTypes"] });
    expect(Object.keys(res.kit)).toEqual(["recordTypes"]);
    expect((await a.db.recordType.findMany()).map((t) => t.nameMany).sort()).toEqual([
      "Lanes",
      "Shipments",
    ]);
    expect(await a.db.automationRule.count()).toBe(0);
    // Organisation B's records are its own.
    expect(await b.db.recordType.count({ where: { nameMany: "Shipments" } })).toBe(0);
  });

  it("stops at the plan's limit and says so, without failing the rest", async () => {
    await db.organisation.update({ where: { id: a.id }, data: { plan: "STARTER" } });
    try {
      // Two record types are there; Starter allows three, and this kit has three more.
      const res = await applyIndustryPack(adminA, {
        pack: "agriculture",
        kit: ["recordTypes", "templates"],
      });
      expect(res.kit.recordTypes).toEqual({ added: 1, skipped: 0, limited: true });
      expect(res.kit.templates).toMatchObject({ added: 2, limited: false });
      expect(await a.db.recordType.count()).toBe(3);
    } finally {
      await db.organisation.update({ where: { id: a.id }, data: { plan: "ENTERPRISE" } });
    }
  });

  it("is for admins only, and a pack with no kit adds nothing", async () => {
    expect(
      (await caught(applyIndustryPack(repA, { pack: "insurance", kit: ["recordTypes"] }))).code,
    ).toBe("FORBIDDEN");
    const res = await applyIndustryPack(adminA, { pack: "custom", kit: ALL });
    expect(res.kit.recordTypes).toEqual({ added: 0, skipped: 0, limited: false });
    expect(
      (await caught(applyIndustryPack(adminA, { pack: "custom", kit: ["robots"] }))).code,
    ).toBe("VALIDATION");
  });
});

describe("the scoring profile follows the industry settings (E22-07)", () => {
  let c: TestOrg;
  let admin: SessionUser;
  let dealId = "";
  const stored = async () => {
    const row = await c.db.opportunity.findUniqueOrThrow({
      where: { id: dealId },
      select: { score: true, grade: true, explanation: true },
    });
    const explanation = row.explanation as unknown as ScoreExplanation;
    return { score: row.score, grade: row.grade, keys: explanation.factors.map((f) => f.key) };
  };

  beforeAll(async () => {
    c = await createTestOrg(`${TAG}c`);
    admin = await c.user("admin", "ADMIN");
    const account = await c.db.account.create({
      data: {
        name: `${TAG} Kafue Foods`,
        sector: "RETAIL",
        lifecycle: "ONBOARDING",
        ownerId: admin.id,
      },
    });
    const deal = await c.db.opportunity.create({
      data: {
        accountId: account.id,
        name: `${TAG} Fibre`,
        amount: 500_000_00,
        stage: "NEGOTIATE",
        ownerId: admin.id,
        budgetConfirmed: true,
        closeDate: new Date(Date.now() + 45 * 86_400_000),
        lastActivityAt: new Date(),
      },
    });
    dealId = deal.id;
    await recomputeOpportunity(c.db, dealId);
  });

  afterAll(async () => {
    await c?.remove();
  });

  it("a B2B organisation is scored on every factor, as the spec says", async () => {
    expect(await organisationScoringProfile(c.id)).toEqual({ off: [] });
    const before = await stored();
    // 100 x 0.75 x 0.6 (no committee) x 0.7 (no engagement) x 0.9 (onboarding) = 28.35
    expect(before.score).toBe(28);
    expect(before.grade).toBe("BRONZE");
    expect(before.keys).toContain("committee");
    expect(before.keys).toHaveLength(8);
  });

  it("switching off the buying committee takes its factor out and rescores the open deals", async () => {
    await saveIndustrySettings(admin, {
      pack: "b2b",
      vocabulary: {},
      disabledFeatures: ["buyingCommittee"],
    });
    const after = await stored();
    // 100 x 0.75 x 0.7 x 0.9 = 47.25, and Silver needs no committee.
    expect(after.score).toBe(47);
    expect(after.grade).toBe("SILVER");
    expect(after.keys).not.toContain("committee");
  });

  it("a pack brings its own profile, and going back to B2B restores the full formula", async () => {
    await saveIndustrySettings(admin, {
      pack: "church",
      vocabulary: {},
      disabledFeatures: [...packFor("church").disabledFeatures],
    });
    expect((await stored()).keys).toEqual(["stage", "engagement", "recency", "health"]);

    await saveIndustrySettings(admin, { pack: "b2b", vocabulary: {}, disabledFeatures: [] });
    const back = await stored();
    expect(back.score).toBe(28);
    expect(back.keys).toHaveLength(8);
  });
});
