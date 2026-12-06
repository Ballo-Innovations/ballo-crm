import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import type { AppError } from "@/lib/errors";
import { getStageConfig } from "@/modules/pipeline/queries";
import { listSectorOptions } from "@/modules/sectors/queries";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { applyIndustryPack, saveIndustrySettings } from "./mutations";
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
    });
    const view = await getIndustryView(a.id);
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
