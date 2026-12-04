import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import type { AppError } from "@/lib/errors";
import { createFakeBrutus, errorReply, extractReply } from "@/lib/fake-brutus";
import { completeOnboarding } from "@/modules/onboarding/mutations";
import { templateSetup } from "@/modules/onboarding/service";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { draftLeadProfileFor, saveLeadProfile } from "./mutations";
import { getLeadProfile, getLeadProfileView } from "./queries";
import { profileFieldErrors, profileReady, templateLeadProfile } from "./service";

// E13-45 against a real database: one profile per organisation, the one read every source uses,
// audited saves held to the schema and the catalogue, Brutus's draft (a fake: no test calls the
// real one) and the template, and isolation between organisations (ADR-005).
const TAG = `lpf${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;
const DESCRIPTION = `${TAG}: we sell dedicated fibre to banks and mines in Lusaka and Kitwe.`;

let a: TestOrg;
let b: TestOrg;
let adminA: SessionUser;
let repA: SessionUser;
let adminB: SessionUser;

const profile = (change: Record<string, unknown> = {}) => ({
  ...templateLeadProfile(["FIB"]),
  sectors: ["BANKING", "MINING"],
  towns: ["Lusaka", "Kitwe"],
  searchPhrases: ["dedicated fibre"],
  ...change,
});

beforeAll(async () => {
  a = await createTestOrg(TAG);
  b = await createTestOrg(`${TAG}b`);
  adminA = await a.user("admin", "ADMIN");
  repA = await a.user("rep", "REP");
  adminB = await b.user("admin", "ADMIN");
  await a.db.product.create({
    data: { code: "FIB", name: "Fibre", category: "Connectivity", listPrice: 100 },
  });
  await b.db.product.create({
    data: { code: "MAIZE", name: "Maize meal", category: "Staples", listPrice: 100 },
  });
}, 60_000);

afterAll(async () => {
  await a.remove();
  await b.remove();
}, 60_000);

describe("getLeadProfile", () => {
  it("is the organisation's own template, from its own catalogue, until one is saved", async () => {
    const mine = await getLeadProfile(a.id);
    expect(mine).toMatchObject({ saved: false, origin: "TEMPLATE", products: ["FIB"] });
    expect(profileReady(mine)).toBe(false);
    expect((await getLeadProfile(b.id)).products).toEqual(["MAIZE"]);
  });

  it("is shown in Settings to admins only", async () => {
    expect((await caught(getLeadProfileView(repA))).code).toBe("FORBIDDEN");
    const view = await getLeadProfileView(adminA);
    expect(view.ready).toBe(false);
    expect(view.catalogue).toEqual([{ code: "FIB", name: "Fibre" }]);
  });
});

describe("saveLeadProfile", () => {
  it("is for admins only", async () => {
    expect((await caught(saveLeadProfile(repA, profile()))).code).toBe("FORBIDDEN");
  });

  it("refuses a wrong value with a message on its field, and saves nothing", async () => {
    const err = await caught(saveLeadProfile(adminA, profile({ towns: ["x".repeat(81)] })));
    expect(err.code).toBe("VALIDATION");
    // The item's own path ("towns.0"); the editor shows it on the towns field.
    expect(profileFieldErrors(err.fields).towns).toContain("town");
    const product = await caught(saveLeadProfile(adminA, profile({ products: ["MAIZE"] })));
    expect(product.fields?.products).toBe("MAIZE is not in your product catalogue.");
    const sector = await caught(saveLeadProfile(adminA, profile({ sectors: ["FARMING"] })));
    expect(sector.fields?.sectors).toBe("FARMING is not one of your sectors.");
    expect(await a.db.leadProfile.count()).toBe(0);
  });

  it("stores sectors named by name as the organisation's keys", async () => {
    const saved = await saveLeadProfile(
      adminB,
      profile({
        products: ["MAIZE"],
        sectors: ["banking"],
        excludedSectors: ["Education & health"],
      }),
    );
    expect(saved).toMatchObject({ sectors: ["BANKING"], excludedSectors: ["EDUCATION_HEALTH"] });
    await b.db.leadProfile.deleteMany();
  });

  it("creates the profile, then updates the same one; each change is audited", async () => {
    const first = await saveLeadProfile(adminA, profile());
    expect(first).toMatchObject({ saved: true, origin: "MANUAL", towns: ["Lusaka", "Kitwe"] });
    expect(profileReady(first)).toBe(true);

    const second = await saveLeadProfile(adminA, profile({ towns: ["Ndola"] }));
    expect(second.towns).toEqual(["Ndola"]);
    expect(await a.db.leadProfile.count()).toBe(1);
    const row = await a.db.leadProfile.findFirstOrThrow();
    expect(row.updatedById).toBe(adminA.id);

    const audit = await a.db.auditLog.findMany({
      where: { entity: "LeadProfile", entityId: row.id },
      orderBy: { at: "asc" },
    });
    expect(audit.map((r) => r.action)).toEqual(["CREATE", "UPDATE"]);
    expect(audit[1]).toMatchObject({
      actorId: adminA.id,
      before: { towns: ["Lusaka", "Kitwe"] },
      after: { towns: ["Ndola"] },
    });
  });
});

describe("isolation (ADR-005)", () => {
  it("never shows or changes another organisation's profile", async () => {
    // B has not saved one: it gets its own template, not A's profile.
    const theirs = await getLeadProfile(b.id);
    expect(theirs).toMatchObject({ saved: false, products: ["MAIZE"], towns: [] });
    expect(await b.db.leadProfile.count()).toBe(0);

    // B saving its own leaves A's alone, and B cannot name A's products.
    const refused = await caught(saveLeadProfile(adminB, profile({ products: ["FIB"] })));
    expect(refused.fields?.products).toContain("FIB");
    await saveLeadProfile(adminB, profile({ products: ["MAIZE"], towns: ["Chipata"] }));
    expect((await getLeadProfile(a.id)).towns).toEqual(["Ndola"]);
    expect((await getLeadProfile(b.id)).towns).toEqual(["Chipata"]);
    expect(await db.leadProfile.count({ where: { organisationId: { in: [a.id, b.id] } } })).toBe(2);
  });
});

describe("draftLeadProfileFor", () => {
  it("is the template when Brutus is not available, and saves nothing", async () => {
    const fake = createFakeBrutus([], errorReply(503));
    const draft = await draftLeadProfileFor(adminB, `${DESCRIPTION} (off)`, fake.deps);
    expect(draft.source).toBe("template");
    expect(draft.profile).toEqual(templateLeadProfile(["MAIZE"]));
  });

  it("is for admins only", async () => {
    expect((await caught(draftLeadProfileFor(repA, DESCRIPTION))).code).toBe("FORBIDDEN");
  });

  it("is Brutus's draft, held to the schema, when Brutus reads the description", async () => {
    const fake = createFakeBrutus(
      extractReply({
        sectors: { value: ["BANKING", "MINING"], quote: "banks and mines" },
        towns: { value: ["Lusaka", "Kitwe"], quote: "in Lusaka and Kitwe" },
        // Not in the description: dropped by acceptExtraction.
        regions: { value: ["Copperbelt"], quote: "Copperbelt Province" },
      }),
    );
    const before = await a.db.leadProfile.findFirstOrThrow();
    const draft = await draftLeadProfileFor(adminA, DESCRIPTION, fake.deps);
    expect(fake.calls).toHaveLength(1);
    expect(draft.source).toBe("ai");
    // Sectors by name, as the onboarding step offers them.
    expect(draft.profile).toMatchObject({
      products: ["FIB"],
      sectors: ["Banking", "Mining"],
      towns: ["Lusaka", "Kitwe"],
      regions: [],
      countries: ["Zambia"],
    });
    // Nothing saved until the admin confirms.
    expect(await a.db.leadProfile.findFirstOrThrow()).toEqual(before);
  });

  it("falls back to the template when Brutus's draft breaks a rule", async () => {
    const long = "k".repeat(90);
    const fake = createFakeBrutus(extractReply({ keywords: { value: [long], quote: long } }));
    const draft = await draftLeadProfileFor(adminA, `${DESCRIPTION} ${long}`, fake.deps);
    expect(draft.source).toBe("template");
  });
});

describe("onboarding saves the confirmed profile", () => {
  let c: TestOrg;
  let adminC: SessionUser;
  beforeAll(async () => {
    c = await createTestOrg(`${TAG}c`);
    await db.organisation.update({ where: { id: c.id }, data: { onboardedAt: null } });
    adminC = await c.user("admin", "ADMIN");
  }, 60_000);
  afterAll(() => c.remove(), 60_000);

  const setup = {
    stages: templateSetup().stages,
    products: [{ code: "TOWER", name: "Tower space", category: "Towers", listPrice: 500 }],
  };

  it("refuses a profile naming a product that is in neither the setup nor the catalogue", async () => {
    const err = await caught(
      completeOnboarding(adminC, {
        ...setup,
        leadProfile: { profile: profile({ products: ["MAIZE"] }), origin: "MANUAL" },
      }),
    );
    expect(err.fields?.["leadProfile.profile.products"]).toContain("MAIZE");
    expect(await c.db.leadProfile.count()).toBe(0);
    expect(await c.db.product.count()).toBe(0);
    const org = await db.organisation.findUniqueOrThrow({ where: { id: c.id } });
    expect(org.onboardedAt).toBeNull();
  });

  it("refuses a wrong value in the profile on its field", async () => {
    const err = await caught(
      completeOnboarding(adminC, {
        ...setup,
        leadProfile: {
          profile: profile({ products: ["TOWER"], sectors: ["FARMING"] }),
          origin: "MANUAL",
        },
      }),
    );
    expect(err.code).toBe("VALIDATION");
    expect(
      Object.keys(err.fields ?? {}).some((k) => k.startsWith("leadProfile.profile.sectors")),
    ).toBe(true);
  });

  it("saves the profile with where it came from, after the products it names", async () => {
    await completeOnboarding(adminC, {
      ...setup,
      leadProfile: { profile: profile({ products: ["tower"] }), origin: "BRUTUS" },
    });
    expect(await getLeadProfile(c.id)).toMatchObject({
      saved: true,
      origin: "BRUTUS",
      products: ["TOWER"],
      sectors: ["BANKING", "MINING"],
    });
    expect(await c.db.auditLog.count({ where: { entity: "LeadProfile" } })).toBe(1);
  });
});
