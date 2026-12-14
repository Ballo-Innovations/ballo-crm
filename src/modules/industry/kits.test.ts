import { describe, expect, it } from "vitest";

import { PLANS } from "@/lib/plans";
import { TRIGGER_KEYS, TRIGGERS_WITH_DAYS } from "@/modules/automation/service";
import { defInputSchema } from "@/modules/customfields/types";
import { pipelineInputSchema, stageSettingsSchema } from "@/modules/pipeline/types";
import { LOST_STAGE, WON_STAGE } from "@/modules/pipeline/types";
import { recordTypeInputSchema } from "@/modules/recordtypes/types";
import { checkDefinition } from "@/modules/reports/service";
import { reportSaveSchema } from "@/modules/reports/types";
import { unknownPlaceholders } from "@/modules/templates/service";
import { SMS_BODY_MAX, templateInputSchema } from "@/modules/templates/types";

import { EMPTY_KIT, isEmptyKit, KIT_PARTS, kitCounts, kitFor, KITS } from "./kits";
import { PACKS } from "./packs";
import { matchPack } from "./service";

// E22-06: what each industry pack brings. Every item is created through its module's own
// write, so here each one is checked against that module's own input rules: a kit that would
// be refused when applied fails this test, not an admin's click.
const PACK_KITS = PACKS.map((p) => [p.key, kitFor(p.key)] as const);

describe("the packs", () => {
  it("cover the industries the product is sold to", () => {
    expect(PACKS.map((p) => p.key)).toEqual(
      expect.arrayContaining([
        "b2b",
        "church",
        "school",
        "ngo",
        "clinic",
        "real-estate",
        "services",
        "finance",
        "insurance",
        "retail",
        "mining",
        "agriculture",
        "construction",
        "logistics",
        "media",
        "hospitality",
        "custom",
      ]),
    );
  });

  it("are suggested by an organisation's own description", () => {
    expect(matchPack("A microfinance lender giving small business loans")).toBe("finance");
    expect(matchPack("Insurance broker for motor and medical aid cover")).toBe("insurance");
    expect(matchPack("A supermarket and wholesale distributor of FMCG")).toBe("retail");
    expect(matchPack("We supply drilling services to copper mining companies")).toBe("mining");
    expect(matchPack("An outgrower scheme supplying seed and fertiliser to farmers")).toBe(
      "agriculture",
    );
    expect(matchPack("Building contractor doing civil engineering and roadworks")).toBe(
      "construction",
    );
    expect(matchPack("Freight forwarding, customs clearing and haulage")).toBe("logistics");
    expect(matchPack("A radio and television broadcaster selling advertising")).toBe("media");
    expect(matchPack("A safari lodge and conference venue with a restaurant")).toBe("hospitality");
  });

  it("still suggest the packs that were there before", () => {
    expect(matchPack("software for banks")).toBe("b2b");
    expect(matchPack("We sell connectivity and cloud to enterprise customers")).toBe("b2b");
    expect(matchPack("It is important that we respond immediately")).toBe("b2b");
  });
});

describe("kitFor", () => {
  it("has a kit for every pack, and an empty one for the custom pack or an unknown key", () => {
    for (const pack of PACKS) expect(KITS[pack.key], pack.key).toBeDefined();
    expect(isEmptyKit(kitFor("custom"))).toBe(true);
    expect(kitFor("nope")).toBe(EMPTY_KIT);
    expect(kitFor(null)).toBe(EMPTY_KIT);
  });

  it("gives every pack but custom something of each kind worth applying", () => {
    for (const [key, kit] of PACK_KITS) {
      if (key === "custom") continue;
      const counts = kitCounts(kit);
      expect(counts.recordTypes, key).toBeGreaterThanOrEqual(1);
      expect(counts.customFields, key).toBeGreaterThanOrEqual(2);
      expect(counts.rules, key).toBeGreaterThanOrEqual(2);
      expect(counts.templates, key).toBeGreaterThanOrEqual(2);
      expect(counts.reports, key).toBeGreaterThanOrEqual(2);
    }
  });

  it("names every part", () => {
    expect(Object.keys(kitCounts(EMPTY_KIT))).toEqual([...KIT_PARTS]);
  });
});

describe.each(PACK_KITS)("the %s kit", (_key, kit) => {
  it("fits the Starter plan", () => {
    expect(kit.recordTypes.length).toBeLessThanOrEqual(PLANS.STARTER.recordTypes!);
    expect(kit.customFields.length).toBeLessThanOrEqual(PLANS.STARTER.customFields!);
    // The main pipeline counts towards the limit.
    expect(kit.pipelines.length + 1).toBeLessThanOrEqual(PLANS.STARTER.pipelines!);
  });

  it("has record types the Record types settings would accept, each named once", () => {
    for (const t of kit.recordTypes) {
      const parsed = recordTypeInputSchema.safeParse(t);
      expect(parsed.success, `${t.nameMany}: ${JSON.stringify(parsed.error?.issues)}`).toBe(true);
      expect(t.links.length, t.nameMany).toBeGreaterThanOrEqual(1);
      expect(t.fields.length, t.nameMany).toBeGreaterThanOrEqual(2);
    }
    const names = kit.recordTypes.map((t) => t.nameMany.toLowerCase());
    expect(new Set(names).size).toBe(names.length);
  });

  it("has custom fields the Custom fields settings would accept, each once per record", () => {
    for (const f of kit.customFields) {
      const parsed = defInputSchema.safeParse(f);
      expect(parsed.success, `${f.label}: ${JSON.stringify(parsed.error?.issues)}`).toBe(true);
    }
    const names = kit.customFields.map((f) => `${f.entity}:${f.label.toLowerCase()}`);
    expect(new Set(names).size).toBe(names.length);
  });

  it("has pipelines with valid names and stages", () => {
    for (const p of kit.pipelines) {
      expect(pipelineInputSchema.safeParse({ name: p.name }).success, p.name).toBe(true);
      expect(p.name.toLowerCase()).not.toBe("main");
      const rows = [
        ...p.stages.map((s) => ({ stage: null, name: s.name, probability: s.probability })),
        { stage: WON_STAGE, name: p.won, probability: 1 },
        { stage: LOST_STAGE, name: p.lost, probability: 0 },
      ];
      const parsed = stageSettingsSchema.safeParse(rows);
      expect(parsed.success, `${p.name}: ${JSON.stringify(parsed.error?.issues)}`).toBe(true);
    }
  });

  it("has automations the rule engine can run, named once", () => {
    for (const r of kit.rules) {
      expect(TRIGGER_KEYS, r.name).toContain(r.trigger);
      expect(r.name.length, r.name).toBeLessThanOrEqual(80);
      expect(typeof r.conditions.days === "number", r.name).toBe(
        TRIGGERS_WITH_DAYS.includes(r.trigger),
      );
      expect(r.actions.length, r.name).toBeGreaterThanOrEqual(1);
      for (const a of r.actions) {
        // Only actions that need nothing of the organisation's own (no user, no template).
        expect(["CREATE_TASK", "NOTIFY"], r.name).toContain(a.type);
        if (a.type === "CREATE_TASK") expect(a.title.length, r.name).toBeLessThanOrEqual(140);
        if (a.type === "NOTIFY") expect(a.message.length, r.name).toBeLessThanOrEqual(200);
      }
    }
    const names = kit.rules.map((r) => r.name.toLowerCase());
    expect(new Set(names).size).toBe(names.length);
  });

  it("has message templates the template library would accept, using only known fields", () => {
    for (const t of kit.templates) {
      const parsed = templateInputSchema.safeParse(t);
      expect(parsed.success, `${t.name}: ${JSON.stringify(parsed.error?.issues)}`).toBe(true);
      expect(unknownPlaceholders(`${t.subject ?? ""} ${t.body}`), t.name).toEqual([]);
      if (t.channel === "SMS") expect(t.body.length, t.name).toBeLessThanOrEqual(SMS_BODY_MAX);
      else expect(t.subject, t.name).toBeTruthy();
    }
    const names = kit.templates.map((t) => t.name.toLowerCase());
    expect(new Set(names).size).toBe(names.length);
  });

  it("has reports the report builder would accept, named once", () => {
    for (const r of kit.reports) {
      const parsed = reportSaveSchema.safeParse(r);
      expect(parsed.success, `${r.name}: ${JSON.stringify(parsed.error?.issues)}`).toBe(true);
      expect(checkDefinition(r.definition), r.name).toEqual([]);
    }
    const names = kit.reports.map((r) => r.name.toLowerCase());
    expect(new Set(names).size).toBe(names.length);
  });

  it("never uses a long dash", () => {
    expect(JSON.stringify(kit)).not.toMatch(/[–—]/);
  });
});
