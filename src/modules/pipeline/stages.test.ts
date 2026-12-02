import { describe, expect, it } from "vitest";

import {
  buildStageConfig,
  DEFAULT_STAGE_CONFIG,
  enabledOpenStages,
  stageLabels,
  STAGE_PROBABILITY,
} from "./service";
import { STAGE_LABEL, stageSettingsSchema } from "./types";

// ADR-005: each organisation names its pipeline stages, sets their win probabilities and
// switches off the open stages it does not use. The six stages themselves are fixed.

describe("default stage settings", () => {
  it("are the spec's names and probabilities, all in use", () => {
    expect(DEFAULT_STAGE_CONFIG.NEGOTIATE).toEqual({
      stage: "NEGOTIATE",
      name: "Negotiate",
      probability: 0.75,
      enabled: true,
    });
    for (const s of Object.values(DEFAULT_STAGE_CONFIG)) {
      expect(s.name).toBe(STAGE_LABEL[s.stage]);
      expect(s.probability).toBe(STAGE_PROBABILITY[s.stage]);
      expect(s.enabled).toBe(true);
    }
  });
});

describe("buildStageConfig", () => {
  it("is the default for an organisation that has saved nothing", () => {
    expect(buildStageConfig([])).toEqual(DEFAULT_STAGE_CONFIG);
  });

  it("lays the organisation's settings over the defaults, stage by stage", () => {
    const config = buildStageConfig([
      { stage: "QUALIFY", name: "New enquiry", probability: 0.05, enabled: true },
      { stage: "DISCOVER", name: "Discover", probability: 0.25, enabled: false },
    ]);
    expect(config.QUALIFY).toMatchObject({ name: "New enquiry", probability: 0.05 });
    expect(config.DISCOVER.enabled).toBe(false);
    expect(config.PROPOSE).toEqual(DEFAULT_STAGE_CONFIG.PROPOSE);
  });

  it("keeps won at 100%, lost at 0% and both in use, whatever was saved", () => {
    const config = buildStageConfig([
      { stage: "CLOSED_WON", name: "Signed", probability: 0.4, enabled: false },
      { stage: "CLOSED_LOST", name: "Dropped", probability: 0.4, enabled: false },
    ]);
    expect(config.CLOSED_WON).toEqual({
      stage: "CLOSED_WON",
      name: "Signed",
      probability: 1,
      enabled: true,
    });
    expect(config.CLOSED_LOST).toMatchObject({ name: "Dropped", probability: 0, enabled: true });
  });
});

describe("enabledOpenStages", () => {
  it("is the four open stages in order by default", () => {
    expect(enabledOpenStages(DEFAULT_STAGE_CONFIG)).toEqual([
      "QUALIFY",
      "DISCOVER",
      "PROPOSE",
      "NEGOTIATE",
    ]);
  });

  it("leaves out the ones switched off", () => {
    const config = buildStageConfig([
      { stage: "DISCOVER", name: "Discover", probability: 0.25, enabled: false },
    ]);
    expect(enabledOpenStages(config)).toEqual(["QUALIFY", "PROPOSE", "NEGOTIATE"]);
  });
});

describe("stageLabels", () => {
  it("gives every stage its name in this organisation", () => {
    const labels = stageLabels(
      buildStageConfig([{ stage: "PROPOSE", name: "Quote sent", probability: 0.5, enabled: true }]),
    );
    expect(labels.PROPOSE).toBe("Quote sent");
    expect(labels.CLOSED_WON).toBe("Closed won");
  });
});

describe("stageSettingsSchema", () => {
  const defaults = Object.values(DEFAULT_STAGE_CONFIG);
  const withStage = (stage: string, change: Record<string, unknown>) =>
    defaults.map((s) => (s.stage === stage ? { ...s, ...change } : s));

  it("accepts the defaults", () => {
    expect(stageSettingsSchema.safeParse(defaults).success).toBe(true);
  });

  it("accepts renamed stages with their own probabilities", () => {
    const out = stageSettingsSchema.parse(
      withStage("QUALIFY", { name: " Lead in ", probability: 0.2 }),
    );
    expect(out.find((s) => s.stage === "QUALIFY")).toMatchObject({
      name: "Lead in",
      probability: 0.2,
    });
  });

  it("needs every stage exactly once", () => {
    expect(stageSettingsSchema.safeParse(defaults.slice(1)).success).toBe(false);
    expect(stageSettingsSchema.safeParse([...defaults, defaults[0]]).success).toBe(false);
  });

  it("refuses a blank or very long name", () => {
    expect(stageSettingsSchema.safeParse(withStage("PROPOSE", { name: " " })).success).toBe(false);
    expect(
      stageSettingsSchema.safeParse(withStage("PROPOSE", { name: "x".repeat(41) })).success,
    ).toBe(false);
  });

  it("refuses an open stage at 0% or 100% (those are lost and won)", () => {
    expect(stageSettingsSchema.safeParse(withStage("QUALIFY", { probability: 0 })).success).toBe(
      false,
    );
    expect(stageSettingsSchema.safeParse(withStage("NEGOTIATE", { probability: 1 })).success).toBe(
      false,
    );
  });

  it("refuses a later stage that is less likely to win than an earlier one", () => {
    expect(stageSettingsSchema.safeParse(withStage("PROPOSE", { probability: 0.2 })).success).toBe(
      false,
    );
  });

  it("ignores the probability of a stage that is switched off when checking the order", () => {
    const settings = withStage("DISCOVER", { enabled: false, probability: 0.9 });
    expect(stageSettingsSchema.safeParse(settings).success).toBe(true);
  });

  it("needs at least two open stages in use", () => {
    const one = defaults.map((s) =>
      ["DISCOVER", "PROPOSE", "NEGOTIATE"].includes(s.stage) ? { ...s, enabled: false } : s,
    );
    expect(stageSettingsSchema.safeParse(one).success).toBe(false);
  });

  it("refuses two stages with the same name", () => {
    expect(stageSettingsSchema.safeParse(withStage("PROPOSE", { name: "qualify" })).success).toBe(
      false,
    );
  });
});
