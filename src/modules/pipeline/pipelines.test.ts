import { describe, expect, it } from "vitest";

import {
  boardToQuery,
  buildStageConfig,
  DEFAULT_STAGE_CONFIG,
  firstOpenStage,
  openStages,
  parseBoardParams,
  pickPipeline,
  pipelineKeyFromName,
  pipelineOfStage,
  planStageSave,
  stagesOfPipeline,
} from "./service";
import { LOST_STAGE, MAIN_PIPELINE, pipelineInputSchema, WON_STAGE } from "./types";

// E22-05: several pipelines in one organisation. Stage keys stay unique across the
// organisation, so one pipeline's view is a slice of the whole stage list.
const PIPELINES = [
  { key: MAIN_PIPELINE, name: "Sales", order: 0, wonName: null, lostName: null },
  { key: "RENEWALS", name: "Renewals", order: 1, wonName: "Renewed", lostName: "Lapsed" },
];
const ROWS = [
  { key: "DUE", name: "Due", probability: 0.5, order: 1, pipelineKey: "RENEWALS" },
  { key: "QUALIFY", name: "Qualify", probability: 0.1, order: 1, pipelineKey: MAIN_PIPELINE },
  { key: "QUOTED", name: "Quoted", probability: 0.8, order: 2, pipelineKey: "RENEWALS" },
  { key: "PROPOSE", name: "Propose", probability: 0.5, order: 2, pipelineKey: MAIN_PIPELINE },
  { key: WON_STAGE, name: "Won", probability: 1, order: 90, pipelineKey: MAIN_PIPELINE },
  { key: LOST_STAGE, name: "Lost", probability: 0, order: 91, pipelineKey: MAIN_PIPELINE },
];
const config = buildStageConfig(ROWS, PIPELINES);

describe("buildStageConfig with pipelines", () => {
  it("lists the main pipeline's open stages first, then each other pipeline's, then won and lost", () => {
    expect(config.map((s) => s.stage)).toEqual([
      "QUALIFY",
      "PROPOSE",
      "DUE",
      "QUOTED",
      WON_STAGE,
      LOST_STAGE,
    ]);
  });

  it("tags only the stages of another pipeline, so a single pipeline reads as it always did", () => {
    expect(config.find((s) => s.stage === "QUALIFY")).toEqual({
      stage: "QUALIFY",
      name: "Qualify",
      probability: 0.1,
    });
    expect(config.find((s) => s.stage === "DUE")?.pipeline).toBe("RENEWALS");
    const single = buildStageConfig(
      DEFAULT_STAGE_CONFIG.map((s, i) => ({
        key: s.stage,
        name: s.name,
        probability: s.probability,
        order: i,
        pipelineKey: MAIN_PIPELINE,
      })),
    );
    expect(single).toEqual(DEFAULT_STAGE_CONFIG);
  });
});

describe("pipelineOfStage", () => {
  it("names the pipeline an open stage belongs to", () => {
    expect(pipelineOfStage(config, "PROPOSE")).toBe(MAIN_PIPELINE);
    expect(pipelineOfStage(config, "QUOTED")).toBe("RENEWALS");
  });

  it("is null for won, lost and unknown stages: closing a deal keeps its pipeline", () => {
    expect(pipelineOfStage(config, WON_STAGE)).toBeNull();
    expect(pipelineOfStage(config, LOST_STAGE)).toBeNull();
    expect(pipelineOfStage(config, "NOPE")).toBeNull();
  });
});

describe("stagesOfPipeline", () => {
  it("keeps one pipeline's open stages and both closed stages", () => {
    const main = stagesOfPipeline(config, MAIN_PIPELINE);
    expect(main.map((s) => s.stage)).toEqual(["QUALIFY", "PROPOSE", WON_STAGE, LOST_STAGE]);
    const renewals = stagesOfPipeline(config, "RENEWALS");
    expect(openStages(renewals).map((s) => s.stage)).toEqual(["DUE", "QUOTED"]);
    expect(firstOpenStage(renewals)).toBe("DUE");
  });

  it("uses the pipeline's own names for won and lost when it has them", () => {
    const renewals = stagesOfPipeline(config, "RENEWALS", PIPELINES[1]);
    expect(renewals.find((s) => s.stage === WON_STAGE)?.name).toBe("Renewed");
    expect(renewals.find((s) => s.stage === LOST_STAGE)?.name).toBe("Lapsed");
    const main = stagesOfPipeline(config, MAIN_PIPELINE, PIPELINES[0]);
    expect(main.find((s) => s.stage === WON_STAGE)?.name).toBe("Won");
  });

  it("keeps the win probabilities scoring reads", () => {
    const renewals = stagesOfPipeline(config, "RENEWALS", PIPELINES[1]);
    expect(renewals.find((s) => s.stage === WON_STAGE)?.probability).toBe(1);
    expect(renewals.find((s) => s.stage === "QUOTED")?.probability).toBe(0.8);
  });
});

describe("pickPipeline", () => {
  it("returns the pipeline asked for", () => {
    expect(pickPipeline(PIPELINES, "RENEWALS").name).toBe("Renewals");
  });

  it("falls back to the main pipeline for nothing, or a key the organisation does not have", () => {
    expect(pickPipeline(PIPELINES, undefined).key).toBe(MAIN_PIPELINE);
    expect(pickPipeline(PIPELINES, null).key).toBe(MAIN_PIPELINE);
    expect(pickPipeline(PIPELINES, "GONE").key).toBe(MAIN_PIPELINE);
  });
});

describe("pipelineKeyFromName", () => {
  it("makes a key from the name", () => {
    expect(pipelineKeyFromName("Renewals", new Set())).toBe("RENEWALS");
  });

  it("never returns the main key or one in use", () => {
    expect(pipelineKeyFromName("Main", new Set())).not.toBe(MAIN_PIPELINE);
    const second = pipelineKeyFromName("Renewals", new Set(["RENEWALS"]));
    expect(second).not.toBe("RENEWALS");
    expect(second).toMatch(/^[A-Z][A-Z0-9_]*$/);
  });
});

describe("pipelineInputSchema", () => {
  it("needs a name and trims it", () => {
    expect(pipelineInputSchema.parse({ name: "  Tenders " })).toEqual({ name: "Tenders" });
    expect(pipelineInputSchema.safeParse({ name: "   " }).success).toBe(false);
    expect(pipelineInputSchema.safeParse({ name: "x".repeat(200) }).success).toBe(false);
  });
});

describe("planStageSave on one pipeline of several", () => {
  it("gives a new stage a key no other pipeline uses", () => {
    const renewals = stagesOfPipeline(config, "RENEWALS", PIPELINES[1]);
    const rows = [
      { stage: "DUE", name: "Due", probability: 0.5 },
      { stage: "QUOTED", name: "Quoted", probability: 0.8 },
      // Same name as a stage of the main pipeline.
      { stage: null, name: "Propose", probability: 0.9 },
      { stage: WON_STAGE, name: "Renewed", probability: 1 },
      { stage: LOST_STAGE, name: "Lapsed", probability: 0 },
    ];
    const plan = planStageSave(
      renewals,
      {},
      rows,
      config.map((s) => s.stage),
    );
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    const added = plan.plan.keep.find((s) => s.name === "Propose");
    expect(added?.isNew).toBe(true);
    expect(added?.key).not.toBe("PROPOSE");
    expect(plan.plan.remove).toEqual([]);
  });
});

describe("board parameters", () => {
  it("carry the pipeline, and leave the main one out of the URL", () => {
    expect(parseBoardParams({ pipeline: "RENEWALS" }).pipeline).toBe("RENEWALS");
    expect(boardToQuery(parseBoardParams({ pipeline: "RENEWALS" }))).toEqual({
      pipeline: "RENEWALS",
    });
    expect(boardToQuery(parseBoardParams({ pipeline: MAIN_PIPELINE }))).toEqual({});
    expect(parseBoardParams({})).toEqual({ q: "", owner: [], grade: [], sector: [] });
  });

  it("drop a pipeline value that is not a key", () => {
    expect(parseBoardParams({ pipeline: "drop table" }).pipeline).toBeUndefined();
  });
});
