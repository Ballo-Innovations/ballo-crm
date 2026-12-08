import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { fieldErrors } from "@/lib/validation";

import {
  buildStageConfig,
  DEFAULT_STAGE_CONFIG,
  firstOpenStage,
  isOpenStage,
  isStandardStageList,
  keepStageKeysByName,
  lastOpenStage,
  openStages,
  planStageSave,
  provisionalWeightedValue,
  stageFieldErrors,
  stageKeyFromName,
  stageLabels,
  stageName,
  stageProbability,
  isScored,
} from "./service";
import {
  DEFAULT_STAGES,
  LOST_STAGE,
  type StageConfig,
  type StageRow,
  stageSettingsSchema,
  WON_STAGE,
} from "./types";

// E12-17 (ADR-005, scoring spec "Stages"): each organisation owns its pipeline: an ordered list of
// two to ten open stages, then exactly one won and one lost stage. A stage keeps its key when it
// is renamed or moved.

const row = (stage: string | null, name: string, probability: number): StageRow => ({
  stage,
  name,
  probability,
});
const defaults = (): StageRow[] => DEFAULT_STAGES.map((s) => ({ ...s }));

/** A list with a stage of its own between Discover and Propose. */
const custom: StageConfig = buildStageConfig([
  { key: "QUALIFY", name: "Qualify", probability: 0.1, order: 1 },
  { key: "DISCOVER", name: "Discover", probability: 0.25, order: 2 },
  { key: "SITE_SURVEY", name: "Site survey", probability: 0.4, order: 3 },
  { key: "PROPOSE", name: "Propose", probability: 0.5, order: 4 },
  { key: "NEGOTIATE", name: "Contract review", probability: 0.8, order: 5 },
  { key: "CLOSED_WON", name: "Signed", probability: 1, order: 6 },
  { key: "CLOSED_LOST", name: "Closed lost", probability: 0, order: 7 },
]);

describe("the standard stage list", () => {
  it("is the scoring spec's names and probabilities, open stages then won then lost", () => {
    expect(DEFAULT_STAGE_CONFIG.map((s) => [s.stage, s.name, s.probability])).toEqual([
      ["QUALIFY", "Qualify", 0.1],
      ["DISCOVER", "Discover", 0.25],
      ["PROPOSE", "Propose", 0.5],
      ["NEGOTIATE", "Negotiate", 0.75],
      ["CLOSED_WON", "Closed won", 1],
      ["CLOSED_LOST", "Closed lost", 0],
    ]);
    expect(isStandardStageList(DEFAULT_STAGE_CONFIG)).toBe(true);
  });

  it("is the same list the migration writes for every organisation", () => {
    const sql = readFileSync(
      fileURLToPath(
        new URL(
          "../../../prisma/migrations/20261204100000_pipeline_stage_keys/migration.sql",
          import.meta.url,
        ),
      ),
      "utf8",
    );
    DEFAULT_STAGES.forEach((s, i) => {
      expect(sql).toContain(
        `('${s.stage}', '${s.name}', ${s.probability}::double precision, ${i + 1})`,
      );
    });
  });
});

describe("buildStageConfig", () => {
  it("puts the open stages in order of position, then won, then lost", () => {
    const config = buildStageConfig([
      { key: "CLOSED_LOST", name: "Dropped", probability: 0, order: 6 },
      { key: "PROPOSE", name: "Quote", probability: 0.5, order: 2 },
      { key: "CLOSED_WON", name: "Signed", probability: 1, order: 5 },
      { key: "QUALIFY", name: "Lead in", probability: 0.1, order: 1 },
    ]);
    expect(config.map((s) => s.stage)).toEqual(["QUALIFY", "PROPOSE", "CLOSED_WON", "CLOSED_LOST"]);
    expect(config.map((s) => s.name)).toEqual(["Lead in", "Quote", "Signed", "Dropped"]);
  });

  it("keeps won at 100% and lost at 0% whatever was stored", () => {
    const config = buildStageConfig([
      { key: "CLOSED_WON", name: "Signed", probability: 0.4, order: 1 },
      { key: "CLOSED_LOST", name: "Dropped", probability: 0.4, order: 2 },
    ]);
    expect(stageProbability(config, WON_STAGE)).toBe(1);
    expect(stageProbability(config, LOST_STAGE)).toBe(0);
    expect(config.find((s) => s.stage === WON_STAGE)?.probability).toBe(1);
  });

  it("always has a won and a lost stage, with the standard names if none is stored", () => {
    const config = buildStageConfig([]);
    expect(config.map((s) => s.name)).toEqual(["Closed won", "Closed lost"]);
  });
});

describe("position helpers", () => {
  it("open stages are every stage but won and lost, in order", () => {
    expect(openStages(custom).map((s) => s.stage)).toEqual([
      "QUALIFY",
      "DISCOVER",
      "SITE_SURVEY",
      "PROPOSE",
      "NEGOTIATE",
    ]);
    expect(isOpenStage("SITE_SURVEY")).toBe(true);
    expect(isOpenStage(WON_STAGE)).toBe(false);
    expect(isOpenStage(LOST_STAGE)).toBe(false);
  });

  it("a new deal starts in the first open stage; reopening lands in the last one", () => {
    const list = buildStageConfig([
      { key: "INTAKE", name: "Intake", probability: 0.2, order: 1 },
      { key: "TENDER", name: "Tender", probability: 0.6, order: 2 },
    ]);
    expect(firstOpenStage(list)).toBe("INTAKE");
    expect(lastOpenStage(list)).toMatchObject({ stage: "TENDER", name: "Tender" });
    expect(firstOpenStage(DEFAULT_STAGE_CONFIG)).toBe("QUALIFY");
    expect(lastOpenStage(DEFAULT_STAGE_CONFIG).stage).toBe("NEGOTIATE");
  });

  it("names and probabilities come from the organisation's list", () => {
    expect(stageLabels(custom).NEGOTIATE).toBe("Contract review");
    expect(stageLabels(custom).CLOSED_WON).toBe("Signed");
    expect(stageName(custom, "SITE_SURVEY")).toBe("Site survey");
    expect(stageProbability(custom, "SITE_SURVEY")).toBe(0.4);
    expect(stageProbability(custom, "NEGOTIATE")).toBe(0.8);
  });

  it("a key the list does not have reads as words and falls back to the standard probability", () => {
    expect(stageName(custom, "OLD_STAGE")).toBe("Old stage");
    expect(stageProbability(DEFAULT_STAGE_CONFIG, "SITE_SURVEY")).toBe(0);
  });

  it("the provisional weighted value uses the organisation's probability", () => {
    expect(provisionalWeightedValue(1_000_000, "SITE_SURVEY", custom)).toBe(400_000);
    expect(provisionalWeightedValue(1_000_000, "NEGOTIATE")).toBe(750_000);
  });

  it("a changed list is no longer the standard one", () => {
    expect(isStandardStageList(custom)).toBe(false);
  });
});

describe("stageKeyFromName", () => {
  it("makes a stable upper-case key from the name", () => {
    expect(stageKeyFromName("Site survey", new Set())).toBe("SITE_SURVEY");
    expect(stageKeyFromName("Évaluation & test", new Set())).toBe("EVALUATION_TEST");
    expect(stageKeyFromName("2nd meeting", new Set())).toBe("S_2ND_MEETING");
    expect(stageKeyFromName("!!", new Set())).toBe("STAGE");
  });

  it("never takes a key the organisation already has", () => {
    expect(stageKeyFromName("Qualify", new Set(["QUALIFY"]))).toBe("QUALIFY_2");
    expect(stageKeyFromName("Qualify", new Set(["QUALIFY", "QUALIFY_2"]))).toBe("QUALIFY_3");
  });
});

describe("stageSettingsSchema", () => {
  const errorsOf = (input: unknown) => {
    const result = stageSettingsSchema.safeParse(input);
    return result.success ? {} : fieldErrors(result.error);
  };

  it("accepts the standard list", () => {
    expect(stageSettingsSchema.safeParse(defaults()).success).toBe(true);
  });

  it("accepts an added stage (no key yet), a new order and renamed stages", () => {
    const rows = [
      row("DISCOVER", " Discovery call ", 0.2),
      row("QUALIFY", "Qualify", 0.3),
      row(null, "Site survey", 0.4),
      row("CLOSED_WON", "Signed", 1),
      row("CLOSED_LOST", "Closed lost", 0),
    ];
    const out = stageSettingsSchema.parse(rows);
    expect(out[0]).toEqual({ stage: "DISCOVER", name: "Discovery call", probability: 0.2 });
    expect(out[2]!.stage).toBeNull();
  });

  it("needs exactly one won and one lost stage", () => {
    const rows = defaults();
    expect(errorsOf(rows.filter((r) => r.stage !== WON_STAGE))).toEqual({
      _form: "Keep one won stage and one lost stage.",
    });
    expect(errorsOf([...rows, row("CLOSED_LOST", "Lost again", 0)])).toEqual({
      _form: "Keep one won stage and one lost stage.",
    });
  });

  it("sends each stage once", () => {
    const rows = defaults();
    expect(errorsOf([row("QUALIFY", "Another", 0.05), ...rows])).toEqual({
      _form: "Send each stage once.",
    });
  });

  it("needs at least two open stages and at most ten", () => {
    const one = [
      row("QUALIFY", "Qualify", 0.1),
      row(WON_STAGE, "Won", 1),
      row(LOST_STAGE, "Lost", 0),
    ];
    expect(errorsOf(one)).toEqual({ _form: "Keep at least 2 open stages." });
    const eleven = Array.from({ length: 11 }, (_, i) =>
      row(null, `Stage ${i + 1}`, 0.05 + i * 0.05),
    );
    expect(errorsOf([...eleven, row(WON_STAGE, "Won", 1), row(LOST_STAGE, "Lost", 0)])).toEqual({
      _form: "Keep at most 10 open stages.",
    });
    const ten = eleven.slice(0, 10);
    expect(
      stageSettingsSchema.safeParse([...ten, row(WON_STAGE, "Won", 1), row(LOST_STAGE, "Lost", 0)])
        .success,
    ).toBe(true);
  });

  it("a repeated name is on the name of both rows that share it", () => {
    const rows = defaults();
    rows[2] = row("PROPOSE", "qualify", 0.5);
    expect(errorsOf(rows)).toEqual({
      "0.name": "Give each stage a different name.",
      "2.name": "Give each stage a different name.",
    });
  });

  it("a blank or very long name is on that row's name", () => {
    const blank = defaults();
    blank[1] = row("DISCOVER", " ", 0.25);
    expect(errorsOf(blank)).toEqual({ "1.name": "Give the stage a name." });
    const long = defaults();
    long[1] = row("DISCOVER", "x".repeat(41), 0.25);
    expect(errorsOf(long)).toEqual({ "1.name": "Keep the name under 40 characters." });
  });

  it("an open stage's probability is between 1% and 99%", () => {
    const message = "An open stage's win probability is between 1% and 99%.";
    const zero = defaults();
    zero[0] = row("QUALIFY", "Qualify", 0);
    expect(errorsOf(zero)).toEqual({ "0.probability": message });
    const full = defaults();
    full[3] = row("NEGOTIATE", "Negotiate", 1);
    expect(errorsOf(full)).toEqual({ "3.probability": message });
  });

  it("a stage less likely to win than the one before it is refused, by position", () => {
    const rows = defaults();
    [rows[1], rows[2]] = [rows[2]!, rows[1]!]; // Propose 50% before Discover 25%
    expect(errorsOf(rows)).toEqual({
      "2.probability": "A later stage cannot be less likely to win than an earlier one.",
    });
  });

  it("ignores what is sent as won and lost probabilities", () => {
    const rows = defaults();
    rows[4] = row(WON_STAGE, "Signed", 0.3);
    expect(stageSettingsSchema.safeParse(rows).success).toBe(true);
  });

  it("refuses a key that cannot be one", () => {
    const rows = defaults();
    rows[0] = row("qualify!", "Qualify", 0.1);
    expect(errorsOf(rows)).toEqual({ "0.stage": "This stage no longer exists. Reload the page." });
  });
});

describe("planStageSave", () => {
  const none = {};

  it("keeps every stage in the order sent, with won and lost last and new keys for new rows", () => {
    const rows = [
      row(WON_STAGE, "Signed", 1),
      row("QUALIFY", "Qualify", 0.1),
      row(null, "Site survey", 0.3),
      row("DISCOVER", "Discover", 0.35),
      row("PROPOSE", "Propose", 0.5),
      row("NEGOTIATE", "Negotiate", 0.75),
      row(LOST_STAGE, "Closed lost", 0),
    ];
    const check = planStageSave(DEFAULT_STAGE_CONFIG, none, rows);
    expect(check.ok).toBe(true);
    if (!check.ok) return;
    expect(check.plan.keep.map((k) => [k.key, k.order, k.isNew])).toEqual([
      ["QUALIFY", 1, false],
      ["SITE_SURVEY", 2, true],
      ["DISCOVER", 3, false],
      ["PROPOSE", 4, false],
      ["NEGOTIATE", 5, false],
      ["CLOSED_WON", 6, false],
      ["CLOSED_LOST", 7, false],
    ]);
    expect(check.plan.keep.find((k) => k.key === WON_STAGE)?.probability).toBe(1);
    expect(check.plan.remove).toEqual([]);
  });

  it("renaming keeps the stage's key", () => {
    const rows = defaults();
    rows[3] = row("NEGOTIATE", "Contract review", 0.8);
    const check = planStageSave(DEFAULT_STAGE_CONFIG, none, rows);
    expect(check.ok && check.plan.keep[3]).toMatchObject({
      key: "NEGOTIATE",
      name: "Contract review",
      probability: 0.8,
    });
  });

  it("removes a stage left out when no deal is in it", () => {
    const rows = defaults().filter((r) => r.stage !== "DISCOVER");
    const check = planStageSave(DEFAULT_STAGE_CONFIG, { QUALIFY: 3 }, rows);
    expect(check.ok && check.plan.remove).toEqual(["DISCOVER"]);
  });

  it("refuses to remove a stage that holds deals, naming it and the count", () => {
    const rows = defaults().filter((r) => r.stage !== "PROPOSE");
    const check = planStageSave(DEFAULT_STAGE_CONFIG, { PROPOSE: 3 }, rows);
    expect(check).toEqual({
      ok: false,
      message:
        "Propose still holds 3 deals, so it cannot be removed. Move them to another stage first.",
      fields: {
        _form:
          "Propose still holds 3 deals, so it cannot be removed. Move them to another stage first.",
      },
    });
    const one = planStageSave(DEFAULT_STAGE_CONFIG, { PROPOSE: 1 }, rows);
    expect(!one.ok && one.message).toBe(
      "Propose still holds 1 deal, so it cannot be removed. Move it to another stage first.",
    );
  });

  it("refuses a key the organisation does not have (another organisation's, or one removed)", () => {
    const rows = defaults();
    rows.splice(1, 0, row("SITE_SURVEY", "Site survey", 0.2));
    const check = planStageSave(DEFAULT_STAGE_CONFIG, none, rows);
    expect(check).toEqual({
      ok: false,
      message: "Reload the page: the stages have changed.",
      fields: { "1.name": "This stage no longer exists. Reload the page." },
    });
  });

  it("a new stage named like an existing key gets a key of its own", () => {
    const rows = defaults().filter((r) => r.stage !== "DISCOVER");
    rows.splice(1, 0, row(null, "Discover", 0.2));
    const check = planStageSave(DEFAULT_STAGE_CONFIG, none, rows);
    expect(check.ok && check.plan.keep[1]).toMatchObject({ key: "DISCOVER_2", isNew: true });
    expect(check.ok && check.plan.remove).toEqual(["DISCOVER"]);
  });
});

describe("keepStageKeysByName (confirming an onboarding draft)", () => {
  it("gives a new row the key of the organisation's open stage with the same name", () => {
    const rows = [
      row(null, "site SURVEY", 0.3),
      row(null, "Brand new", 0.5),
      row(WON_STAGE, "Closed won", 1),
      row(LOST_STAGE, "Closed lost", 0),
    ];
    expect(keepStageKeysByName(custom, rows).map((r) => r.stage)).toEqual([
      "SITE_SURVEY",
      null,
      WON_STAGE,
      LOST_STAGE,
    ]);
  });

  it("never matches a stage twice, nor one already sent with its key", () => {
    const rows = [row("SITE_SURVEY", "Survey", 0.3), row(null, "Site survey", 0.4)];
    expect(keepStageKeysByName(custom, rows).map((r) => r.stage)).toEqual(["SITE_SURVEY", null]);
  });
});

describe("stageFieldErrors", () => {
  it("keeps a row's field by its place in what was sent", () => {
    expect(stageFieldErrors({ "2.name": "Give the stage a name." })).toEqual({
      fields: { "2.name": "Give the stage a name." },
      form: null,
    });
  });

  it("reads the keys onboarding gets back, which sit under stages", () => {
    expect(stageFieldErrors({ "stages.0.probability": "Enter a win probability." }).fields).toEqual(
      { "0.probability": "Enter a win probability." },
    );
  });

  it("keeps the first message that belongs to no row for the form", () => {
    expect(stageFieldErrors({ _form: "Keep one won stage and one lost stage." })).toEqual({
      fields: {},
      form: "Keep one won stage and one lost stage.",
    });
  });

  it("is empty when there is nothing to show", () => {
    expect(stageFieldErrors(undefined)).toEqual({ fields: {}, form: null });
  });
});

describe("isScored (card, list and drawer agree)", () => {
  it("treats a null or zero score as not scored", () => {
    expect(isScored(null)).toBe(false);
    expect(isScored(undefined)).toBe(false);
    expect(isScored(0)).toBe(false);
    expect(isScored(1)).toBe(true);
    expect(isScored(58)).toBe(true);
  });
});
