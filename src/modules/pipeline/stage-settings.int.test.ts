import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import type { AppError } from "@/lib/errors";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { changeOpportunityStage, createOpportunity, saveStageSettings } from "./mutations";
import { getStageConfig, getStageSettings } from "./queries";
import { DEFAULT_STAGE_CONFIG } from "./service";
import type { StageRow } from "./types";

// E12-17 and E12-18: what the Settings "Pipeline stages" tab reads, how a save adds, renames,
// reorders and removes stages, and how a refused save names its field.
const TAG = `ss${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const defaults = (): StageRow[] => DEFAULT_STAGE_CONFIG.map((s) => ({ ...s }));
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;

let org: TestOrg;
let admin: SessionUser;
let rep: SessionUser;
let accountId: string;

beforeAll(async () => {
  org = await createTestOrg(TAG);
  admin = await org.user("admin", "ADMIN");
  rep = await org.user("rep", "REP");
  const account = await org.db.account.create({
    data: { name: `${TAG} Kafue Foods`, sector: "RETAIL", ownerId: rep.id },
  });
  accountId = account.id;
}, 120_000);

afterAll(async () => {
  await org?.remove();
}, 120_000);

const deal = (name: string, stage: string) =>
  org.db.opportunity.create({
    data: {
      name: `${TAG} ${name}`,
      accountId,
      ownerId: rep.id,
      amount: 5_000_000,
      stage,
      closeDate: new Date("2027-03-31"),
    },
  });

describe("a new organisation", () => {
  it("starts with the standard stages, stored as its own rows, marked as not yet changed", async () => {
    expect(await org.db.pipelineStage.count()).toBe(6);
    const view = await getStageSettings(admin);
    expect(view.stages).toEqual(DEFAULT_STAGE_CONFIG);
    expect(view.customised).toBe(false);
    expect(view.deals).toEqual({});
    expect(view.openDealTotal).toBe(0);
  });
});

describe("getStageSettings", () => {
  it("counts the deals each stage holds, whoever owns them; only open ones are rescored", async () => {
    await deal("Racks", "PROPOSE");
    await deal("Fibre", "PROPOSE");
    await deal("Voice", "NEGOTIATE");
    await deal("Signed", "CLOSED_WON");
    const view = await getStageSettings(admin);
    expect(view.deals).toEqual({ PROPOSE: 2, NEGOTIATE: 1, CLOSED_WON: 1 });
    expect(view.openDealTotal).toBe(3);
  });

  it("is for admins only", async () => {
    expect((await caught(getStageSettings(rep))).code).toBe("FORBIDDEN");
  });
});

describe("saveStageSettings (E12-17)", () => {
  it("adds a stage of the organisation's own, in the place it was put, with a key from its name", async () => {
    const rows = defaults();
    rows.splice(2, 0, { stage: null, name: "Site survey", probability: 0.4 });
    const saved = await saveStageSettings(admin, rows);
    expect(saved.map((s) => s.stage)).toEqual([
      "QUALIFY",
      "DISCOVER",
      "SITE_SURVEY",
      "PROPOSE",
      "NEGOTIATE",
      "CLOSED_WON",
      "CLOSED_LOST",
    ]);
    expect((await getStageSettings(admin)).customised).toBe(true);
  });

  it("a deal moved into the new stage is scored with its probability and name", async () => {
    const d = await createOpportunity(admin, {
      accountId,
      name: `${TAG} Survey deal`,
      amount: "100,000",
      closeDate: "2027-03-31",
      stage: "DISCOVER",
    });
    await changeOpportunityStage(admin, d.id, { stage: "SITE_SURVEY" });
    const scored = await org.db.opportunity.findUniqueOrThrow({
      where: { id: d.id },
      select: { stage: true, explanation: true },
    });
    expect(scored.stage).toBe("SITE_SURVEY");
    const factors = (
      scored.explanation as { factors: { key: string; label: string; value: number }[] }
    ).factors;
    expect(factors.find((f) => f.key === "stage")).toMatchObject({
      label: "Stage: Site survey",
      value: 0.4,
    });
  });

  it("renaming and reordering keep each stage's key, so its deals stay with it", async () => {
    const current = await getStageConfig(org.db);
    const rows: StageRow[] = current.map((s) =>
      s.stage === "SITE_SURVEY" ? { ...s, name: "Feasibility" } : { ...s },
    );
    // Move Feasibility (40%) ahead of Discover (25%), lowering it to keep the order rule.
    const at = rows.findIndex((r) => r.stage === "SITE_SURVEY");
    const [feas] = rows.splice(at, 1);
    rows.splice(1, 0, { ...feas!, probability: 0.2 });
    const saved = await saveStageSettings(admin, rows);
    expect(saved.slice(0, 3).map((s) => [s.stage, s.name])).toEqual([
      ["QUALIFY", "Qualify"],
      ["SITE_SURVEY", "Feasibility"],
      ["DISCOVER", "Discover"],
    ]);
    expect(
      await org.db.opportunity.count({
        where: { name: `${TAG} Survey deal`, stage: "SITE_SURVEY" },
      }),
    ).toBe(1);
  });

  it("removes a stage no deal is in", async () => {
    const rows = (await getStageConfig(org.db))
      .filter((s) => s.stage !== "QUALIFY")
      .map((s) => ({ ...s }));
    const saved = await saveStageSettings(admin, rows);
    expect(saved.some((s) => s.stage === "QUALIFY")).toBe(false);
    expect(await org.db.pipelineStage.count({ where: { key: "QUALIFY" } })).toBe(0);
  });

  it("refuses to remove a stage that holds deals, and saves nothing", async () => {
    const before = await getStageSettings(admin);
    const rows = before.stages.filter((s) => s.stage !== "PROPOSE").map((s) => ({ ...s }));
    const err = await caught(saveStageSettings(admin, rows));
    expect(err.code).toBe("CONFLICT");
    expect(err.message).toBe(
      "Propose still holds 2 deals, so it cannot be removed. Move them to another stage first.",
    );
    expect(await getStageSettings(admin)).toEqual(before);
  });

  it("the database refuses it too: a stage that holds deals cannot be deleted", async () => {
    await expect(org.db.pipelineStage.deleteMany({ where: { key: "PROPOSE" } })).rejects.toThrow();
    expect(await org.db.pipelineStage.count({ where: { key: "PROPOSE" } })).toBe(1);
  });

  it("won and lost cannot be left out", async () => {
    const rows = (await getStageConfig(org.db))
      .filter((s) => s.stage !== "CLOSED_LOST")
      .map((s) => ({ ...s }));
    const err = await caught(saveStageSettings(admin, rows));
    expect(err.code).toBe("VALIDATION");
    expect(err.message).toBe("Keep one won stage and one lost stage.");
  });

  it("a new deal starts in the first open stage when none is picked", async () => {
    const d = await createOpportunity(admin, {
      accountId,
      name: `${TAG} Default start`,
      amount: "1,000",
      closeDate: "2027-03-31",
    });
    expect(d.stage).toBe((await getStageConfig(org.db))[0]!.stage);
  });

  it("a deal cannot be moved to a stage the organisation does not have", async () => {
    const d = await deal("Nowhere", "PROPOSE");
    const err = await caught(changeOpportunityStage(admin, d.id, { stage: "QUALIFY" }));
    expect(err.code).toBe("VALIDATION");
    expect(err.fields?.stage).toBe("Pick a stage your pipeline uses.");
  });
});

describe("saveStageSettings, as the settings screen uses it (E12-18)", () => {
  it("refuses a non-admin with FORBIDDEN and saves nothing", async () => {
    const before = await getStageSettings(admin);
    const rows = before.stages.map((s) =>
      s.stage === "DISCOVER" ? { ...s, name: "Taken over" } : { ...s },
    );
    const err = await caught(saveStageSettings(rep, rows));
    expect(err.code).toBe("FORBIDDEN");
    expect(await getStageSettings(admin)).toEqual(before);
  });

  it("names the field of a broken rule, and saves nothing", async () => {
    const before = await getStageSettings(admin);
    const rows = before.stages.map((s) => ({ ...s }));
    const propose = rows.findIndex((r) => r.stage === "PROPOSE");
    const discover = rows.findIndex((r) => r.stage === "DISCOVER");
    rows[discover] = { ...rows[discover]!, name: "propose" };
    const err = await caught(saveStageSettings(admin, rows));
    expect(err.code).toBe("VALIDATION");
    expect(err.fields).toEqual({
      [`${discover}.name`]: "Give each stage a different name.",
      [`${propose}.name`]: "Give each stage a different name.",
    });
    expect(await getStageSettings(admin)).toEqual(before);
  });
});
