import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import type { AppError } from "@/lib/errors";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import {
  changeOpportunityStage,
  createOpportunity,
  createPipeline,
  deletePipeline,
  renamePipeline,
  saveStageSettings,
} from "./mutations";
import { getPipelines, getStageConfig, getStageSettings, listBoard } from "./queries";
import { DEFAULT_STAGE_CONFIG, openStages, stagesOfPipeline } from "./service";
import { LOST_STAGE, MAIN_PIPELINE, WON_STAGE } from "./types";

// E22-05: several pipelines in one organisation, against a real database: who may add one,
// what it starts with, how its stages are saved apart from the main pipeline's, which board a
// deal shows on, and isolation between organisations.
const TAG = `pl${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;

let org: TestOrg;
let other: TestOrg;
let admin: SessionUser;
let rep: SessionUser;
let otherAdmin: SessionUser;
let accountId = "";
let renewals = "";

const dealInput = (name: string, over: Record<string, string> = {}) => ({
  accountId,
  name: `${TAG} ${name}`,
  amount: "10,000",
  closeDate: "2027-03-31",
  productCodes: "",
  competitorPresent: "false",
  budgetConfirmed: "false",
  ...over,
});
const board = (pipeline?: string) =>
  listBoard(admin, { q: "", owner: [], grade: [], sector: [], pipeline });

beforeAll(async () => {
  org = await createTestOrg(TAG);
  other = await createTestOrg(`${TAG}o`);
  admin = await org.user("admin", "ADMIN");
  rep = await org.user("rep", "REP");
  otherAdmin = await other.user("admin", "ADMIN");
  accountId = (
    await org.db.account.create({
      data: { name: `${TAG} Kafue Foods`, sector: "RETAIL", ownerId: rep.id },
    })
  ).id;
}, 120_000);

afterAll(async () => {
  await org?.remove();
  await other?.remove();
}, 120_000);

describe("a new organisation", () => {
  it("has one pipeline, the main one, holding its standard stages", async () => {
    expect(await getPipelines(org.db)).toEqual([
      { key: MAIN_PIPELINE, name: "Main", order: 0, wonName: null, lostName: null },
    ]);
    const view = await getStageSettings(admin);
    expect(view.pipeline).toBe(MAIN_PIPELINE);
    expect(view.pipelines).toHaveLength(1);
    expect(view.stages).toEqual(DEFAULT_STAGE_CONFIG);
    expect(await getStageConfig(org.db)).toEqual(DEFAULT_STAGE_CONFIG);
  });
});

describe("createPipeline", () => {
  it("is for admins only", async () => {
    expect((await caught(createPipeline(rep, { name: "Renewals" }))).code).toBe("FORBIDDEN");
  });

  it("needs a name", async () => {
    const err = await caught(createPipeline(admin, { name: "  " }));
    expect(err.code).toBe("VALIDATION");
    expect(err.fields?.name).toBe("Give the pipeline a name.");
  });

  it("adds a pipeline with starter stages of its own and writes the audit trail", async () => {
    const created = await createPipeline(admin, { name: "Renewals" });
    renewals = created.key;
    expect(created).toMatchObject({ key: "RENEWALS", name: "Renewals" });
    const all = await getStageConfig(org.db);
    const own = openStages(stagesOfPipeline(all, renewals));
    expect(own.map((s) => s.name)).toEqual(["New", "In progress", "Agreed"]);
    // The main pipeline is as it was.
    expect(stagesOfPipeline(all, MAIN_PIPELINE)).toEqual(DEFAULT_STAGE_CONFIG);
    const audit = await org.db.auditLog.findFirst({
      where: { entity: "Pipeline", entityId: renewals, action: "CREATE" },
    });
    expect(audit?.actorId).toBe(admin.id);
  });

  it("refuses a name already in use, whatever its case", async () => {
    const err = await caught(createPipeline(admin, { name: "renewals" }));
    expect(err.code).toBe("CONFLICT");
    expect(err.fields?.name).toBeTruthy();
  });

  it("stops at the plan's limit", async () => {
    await db.organisation.update({ where: { id: other.id }, data: { plan: "STARTER" } });
    try {
      await createPipeline(otherAdmin, { name: "Tenders" });
      const err = await caught(createPipeline(otherAdmin, { name: "Partners" }));
      expect(err.code).toBe("FORBIDDEN");
      expect(err.message).toContain("2 pipelines");
    } finally {
      await db.organisation.update({ where: { id: other.id }, data: { plan: "ENTERPRISE" } });
    }
  });
});

describe("stage settings per pipeline", () => {
  it("shows one pipeline's stages, and every pipeline with its deal count", async () => {
    const view = await getStageSettings(admin, renewals);
    expect(view.pipeline).toBe(renewals);
    expect(view.pipelines.map((p) => [p.key, p.deals])).toEqual([
      [MAIN_PIPELINE, 0],
      [renewals, 0],
    ]);
    expect(view.stages.map((s) => s.name)).toEqual([
      "New",
      "In progress",
      "Agreed",
      "Closed won",
      "Closed lost",
    ]);
    expect(view.customised).toBe(true);
  });

  it("falls back to the main pipeline for a key the organisation does not have", async () => {
    expect((await getStageSettings(admin, "GONE")).pipeline).toBe(MAIN_PIPELINE);
  });

  it("saves one pipeline's stages and its own names for won and lost, leaving the main one alone", async () => {
    const view = await getStageSettings(admin, renewals);
    const [first, second, third] = view.stages;
    const saved = await saveStageSettings(
      admin,
      [
        { stage: first!.stage, name: "Due", probability: 0.3 },
        { stage: second!.stage, name: second!.name, probability: second!.probability },
        { stage: third!.stage, name: third!.name, probability: third!.probability },
        // A name the main pipeline already uses: it gets a key of its own.
        { stage: null, name: "Negotiate", probability: 0.9 },
        { stage: WON_STAGE, name: "Renewed", probability: 1 },
        { stage: LOST_STAGE, name: "Lapsed", probability: 0 },
      ],
      renewals,
    );
    expect(saved.map((s) => s.name)).toEqual([
      "Due",
      "In progress",
      "Agreed",
      "Negotiate",
      "Renewed",
      "Lapsed",
    ]);
    const added = saved.find((s) => s.name === "Negotiate");
    expect(added?.stage).not.toBe("NEGOTIATE");

    const main = await getStageSettings(admin);
    expect(main.stages).toEqual(DEFAULT_STAGE_CONFIG);
    expect(main.customised).toBe(false);
    const again = await getStageSettings(admin, renewals);
    expect(again.stages.map((s) => s.name)).toEqual(saved.map((s) => s.name));
  });

  it("refuses a row naming a stage of another pipeline", async () => {
    const view = await getStageSettings(admin, renewals);
    const err = await caught(
      saveStageSettings(
        admin,
        [
          { stage: "QUALIFY", name: "Qualify", probability: 0.1 },
          ...view.stages.map((s) => ({ stage: s.stage, name: s.name, probability: s.probability })),
        ],
        renewals,
      ),
    );
    expect(err.code).toBe("CONFLICT");
  });
});

describe("deals and their pipeline", () => {
  let mainDeal = "";
  let renewalDeal = "";
  let due = "";

  it("a deal carries the pipeline of the stage it starts in", async () => {
    due = (await getStageSettings(admin, renewals)).stages[0]!.stage;
    mainDeal = (await createOpportunity(rep, dealInput("Fibre"))).id;
    renewalDeal = (await createOpportunity(rep, dealInput("Renewal 2027", { stage: due }))).id;
    const rows = await org.db.opportunity.findMany({
      where: { id: { in: [mainDeal, renewalDeal] } },
      select: { id: true, pipelineKey: true, stage: true },
    });
    expect(rows.find((r) => r.id === mainDeal)).toMatchObject({
      pipelineKey: MAIN_PIPELINE,
      stage: "QUALIFY",
    });
    expect(rows.find((r) => r.id === renewalDeal)).toMatchObject({
      pipelineKey: renewals,
      stage: due,
    });
  });

  it("each board shows its own pipeline's deals", async () => {
    expect((await board()).cards.map((c) => c.id)).toEqual([mainDeal]);
    expect((await board(renewals)).cards.map((c) => c.id)).toEqual([renewalDeal]);
    // A pipeline the organisation does not have reads as the main one.
    expect((await board("GONE")).cards.map((c) => c.id)).toEqual([mainDeal]);
  });

  it("a deal closed as won keeps its pipeline", async () => {
    await changeOpportunityStage(rep, renewalDeal, { stage: WON_STAGE });
    const row = await org.db.opportunity.findUniqueOrThrow({
      where: { id: renewalDeal },
      select: { pipelineKey: true, stage: true },
    });
    expect(row).toEqual({ pipelineKey: renewals, stage: WON_STAGE });
    const view = await getStageSettings(admin, renewals);
    expect(view.pipelines.find((p) => p.key === renewals)?.deals).toBe(1);
  });

  it("a stage that holds a deal cannot be removed from its pipeline", async () => {
    const view = await getStageSettings(admin);
    const err = await caught(
      saveStageSettings(
        admin,
        view.stages
          .filter((s) => s.stage !== "QUALIFY")
          .map((s) => ({ stage: s.stage, name: s.name, probability: s.probability })),
      ),
    );
    expect(err.code).toBe("CONFLICT");
    expect(err.message).toContain("Qualify still holds 1 deal");
  });
});

describe("renamePipeline", () => {
  it("renames any pipeline, the main one included", async () => {
    expect((await renamePipeline(admin, MAIN_PIPELINE, { name: "New business" })).name).toBe(
      "New business",
    );
    expect((await renamePipeline(admin, renewals, { name: "Renewals 2027" })).key).toBe(renewals);
  });

  it("refuses another pipeline's name, and a pipeline that does not exist", async () => {
    expect((await caught(renamePipeline(admin, renewals, { name: "New business" }))).code).toBe(
      "CONFLICT",
    );
    expect((await caught(renamePipeline(admin, "GONE", { name: "Anything" }))).code).toBe(
      "NOT_FOUND",
    );
  });

  it("is for admins only", async () => {
    expect((await caught(renamePipeline(rep, renewals, { name: "Mine" }))).code).toBe("FORBIDDEN");
  });
});

describe("deletePipeline", () => {
  it("never deletes the main pipeline", async () => {
    expect((await caught(deletePipeline(admin, MAIN_PIPELINE))).code).toBe("CONFLICT");
  });

  it("refuses a pipeline that has held a deal", async () => {
    const err = await caught(deletePipeline(admin, renewals));
    expect(err.code).toBe("CONFLICT");
    expect(await getPipelines(org.db)).toHaveLength(2);
  });

  it("deletes an empty pipeline with its stages", async () => {
    const tenders = await createPipeline(admin, { name: "Tenders" });
    const before = (await getStageConfig(org.db)).length;
    await deletePipeline(admin, tenders.key);
    expect((await getPipelines(org.db)).map((p) => p.key)).toEqual([MAIN_PIPELINE, renewals]);
    expect((await getStageConfig(org.db)).length).toBe(before - 3);
  });

  it("is for admins only", async () => {
    expect((await caught(deletePipeline(rep, renewals))).code).toBe("FORBIDDEN");
  });
});

describe("isolation", () => {
  it("one organisation never sees or changes another's pipelines", async () => {
    const theirs = await getPipelines(other.db);
    expect(theirs.map((p) => p.name)).toEqual(["Main", "Tenders"]);
    expect((await caught(renamePipeline(otherAdmin, renewals, { name: "Taken" }))).code).toBe(
      "NOT_FOUND",
    );
    expect((await caught(deletePipeline(otherAdmin, renewals))).code).toBe("NOT_FOUND");
    expect((await getStageSettings(otherAdmin, renewals)).pipeline).toBe(MAIN_PIPELINE);
  });
});
