import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import type { TenantClient } from "@/lib/tenant-db";

import { ENRICHERS } from "../enrichers";
import type { Enricher } from "../enrichers/types";
import { assignStep } from "./assign";
import { enrichStep, runEnrichers } from "./enrich";
import { applyPatch, DEFAULT_STEPS, runSteps, STEP_ORDER } from "./index";
import { scoreStep } from "./score";
import { triageStep } from "./triage";
import type { StepContext, StepLead, Steps } from "./types";

// E13-03: the contract every intake step and enricher keeps. Later tickets replace a step's body
// (E13-28 triage, E13-29/32/39 enrichers, E13-30 score, E13-18 assign); these tests pin the
// interface and the runner's promise that a failing step never loses the lead.
const NOW = new Date("2026-12-03T08:00:00.000Z");

const lead = (over: Partial<StepLead> = {}): StepLead => ({
  company: "Kitwe Copper Haulage",
  contactName: "Ruth Phiri",
  email: "ruth@kch.zm",
  phone: null,
  sector: null,
  notes: "WhatsApp, 3 Dec 2026, 10:00: Need fibre",
  channel: "WHATSAPP",
  kind: "NEW_BUSINESS",
  status: "NEW",
  sourceKey: "whatsapp",
  campaign: null,
  confidence: 85,
  accountId: null,
  contractId: null,
  ownerId: null,
  triage: null,
  rejectedReason: null,
  fitScore: null,
  grade: null,
  fitFactors: null,
  enrichment: {},
  slaDueAt: null,
  evidence: [],
  messages: [],
  identities: [],
  ...over,
});

// The shipped steps never touch the database; a test that needs it uses an integration test.
const db = {} as TenantClient;
const base = { organisationId: "org_test", db, now: NOW, actorId: null };
const ctx: StepContext = { ...base, signal: new AbortController().signal };

// The shipped steps with assign as the pass-through it was before E13-18, for the tests below
// that pin the other steps and the runner without a database.
const NO_DB_STEPS: Steps = {
  ...DEFAULT_STEPS,
  assign: { name: "assign", timeoutMs: 1000, run: async () => ({}) },
};

describe("the shipped steps are pass-throughs", () => {
  it.each([
    ["triage", triageStep],
    ["enrich", enrichStep],
    ["score", scoreStep],
  ] as const)("%s returns no change and leaves the lead as it was", async (name, step) => {
    const input = lead();
    const frozen = structuredClone(input);
    expect(step.name).toBe(name);
    expect(step.timeoutMs).toBeGreaterThan(0);
    expect(await step.run(input, ctx)).toEqual({});
    expect(input).toEqual(frozen);
  });

  // E13-18 replaced the assign step's body: it reads the organisation's members, so its
  // behaviour is proved in routing.test.ts and assign.int.test.ts; here only its contract.
  it("assign keeps the step contract", () => {
    expect(assignStep.name).toBe("assign");
    expect(assignStep.timeoutMs).toBeGreaterThan(0);
  });

  it("runs triage, enrich, score and assign, in that order", async () => {
    expect(STEP_ORDER).toEqual(["triage", "enrich", "score", "assign"]);
    expect(Object.keys(DEFAULT_STEPS).sort()).toEqual([...STEP_ORDER].sort());
    const input = lead();
    expect(await runSteps(input, base, NO_DB_STEPS)).toEqual({ lead: input, failures: [] });
  });
});

describe("the runner", () => {
  const seen: string[] = [];
  const recording: Steps = {
    triage: {
      name: "triage",
      timeoutMs: 1000,
      run: async (l) => {
        seen.push(`triage:${l.status}`);
        return { triage: "SALES" };
      },
    },
    enrich: {
      name: "enrich",
      timeoutMs: 1000,
      run: async (l) => {
        seen.push(`enrich:${l.triage}`);
        return { enrichment: { town: { value: "Kitwe", at: NOW.toISOString() } } };
      },
    },
    score: {
      name: "score",
      timeoutMs: 1000,
      run: async (l) => {
        seen.push(`score:${String(l.enrichment.town?.value)}`);
        return { fitScore: 68, grade: "GOLD", fitFactors: { sector: 25 } };
      },
    },
    assign: {
      name: "assign",
      timeoutMs: 1000,
      run: async (l) => {
        seen.push(`assign:${l.grade}`);
        return { ownerId: "u1", slaDueAt: NOW };
      },
    },
  };

  it("hands each step the lead as the steps before it left it", async () => {
    seen.length = 0;
    const { lead: out, failures } = await runSteps(lead(), base, recording);
    expect(seen).toEqual(["triage:NEW", "enrich:SALES", "score:Kitwe", "assign:GOLD"]);
    expect(failures).toEqual([]);
    expect(out).toMatchObject({
      triage: "SALES",
      fitScore: 68,
      grade: "GOLD",
      fitFactors: { sector: 25 },
      ownerId: "u1",
      slaDueAt: NOW,
    });
  });

  it("skips a step that throws, logs it, and still runs the rest", async () => {
    const steps: Steps = {
      ...recording,
      enrich: {
        name: "enrich",
        timeoutMs: 1000,
        run: async () => {
          throw new Error("site down");
        },
      },
    };
    const { lead: out, failures } = await runSteps(lead(), base, steps);
    expect(failures).toEqual([{ step: "enrich", error: "site down" }]);
    expect(out).toMatchObject({ triage: "SALES", grade: "GOLD", ownerId: "u1" });
    expect(out.enrichment).toEqual({});
  });

  it("skips a step that runs out of time and aborts its signal", async () => {
    let aborted = false;
    const steps: Steps = {
      ...recording,
      score: {
        name: "score",
        timeoutMs: 20,
        run: (_l, c) =>
          new Promise(() => {
            c.signal.addEventListener("abort", () => {
              aborted = true;
            });
          }),
      },
    };
    const { lead: out, failures } = await runSteps(lead(), base, steps);
    expect(failures).toEqual([{ step: "score", error: "score took longer than 20 ms" }]);
    expect(aborted).toBe(true);
    expect(out).toMatchObject({ fitScore: null, ownerId: "u1" });
  });

  it("records a thrown non-error as text", async () => {
    const steps: Steps = {
      ...DEFAULT_STEPS,
      assign: {
        name: "assign",
        timeoutMs: 1000,
        run: () => Promise.reject("no owner"),
      },
    };
    expect((await runSteps(lead(), base, steps)).failures).toEqual([
      { step: "assign", error: "no owner" },
    ]);
  });
});

describe("applying a step's change", () => {
  it("triage may reject, with a reason or a default one", () => {
    expect(
      applyPatch(lead(), "triage", { triage: "SPAM", status: "REJECTED", rejectedReason: "Spam" }),
    ).toMatchObject({ triage: "SPAM", status: "REJECTED", rejectedReason: "Spam" });
    expect(applyPatch(lead(), "triage", { status: "REJECTED" })).toMatchObject({
      status: "REJECTED",
      rejectedReason: "Turned down by triage",
    });
    expect(applyPatch(lead(), "triage", {})).toEqual(lead());
  });

  it("enrich fills only empty fields and keeps earlier values", () => {
    const out = applyPatch(
      lead({ email: "ruth@kch.zm", enrichment: { town: { value: "Kitwe", at: "t1" } } }),
      "enrich",
      {
        enrichment: { town: { value: "Ndola", at: "t2" }, size: { value: 120, at: "t2" } },
        fill: { sector: "MINING", email: "other@kch.zm" },
      },
    );
    expect(out.enrichment).toEqual({
      town: { value: "Kitwe", at: "t1" },
      size: { value: 120, at: "t2" },
    });
    expect(out).toMatchObject({ sector: "MINING", email: "ruth@kch.zm" });
  });

  it("score is clamped to 0 to 100 and may be cleared", () => {
    expect(applyPatch(lead(), "score", { fitScore: 140.6 }).fitScore).toBe(100);
    expect(applyPatch(lead({ fitScore: 50 }), "score", { fitScore: null }).fitScore).toBeNull();
  });

  it("assign sets the owner and the first-response deadline", () => {
    expect(applyPatch(lead({ ownerId: "u1" }), "assign", { ownerId: null })).toMatchObject({
      ownerId: null,
      slaDueAt: null,
    });
  });
});

describe("enrichers", () => {
  it("has one registered enricher per folder, named after it", () => {
    const dir = join(__dirname, "..", "enrichers");
    const folders = readdirSync(dir)
      .filter((f) => statSync(join(dir, f)).isDirectory())
      .sort();
    expect(folders).toEqual(["company-profile", "decision-makers", "tender-document"]);
    expect(ENRICHERS.map((e) => e.key).sort()).toEqual(folders);
  });

  it.each(ENRICHERS.map((e) => [e.key, e] as const))(
    "%s ships as a stub that finds nothing",
    async (_key, enricher) => {
      expect(await enricher.run(lead(), ctx)).toEqual({});
    },
  );

  it("runs every enricher, each seeing what the ones before found, and skips one that throws", async () => {
    const found: Enricher = {
      key: "a",
      run: async () => ({
        enrichment: { town: { value: "Kitwe", at: "t" } },
        fill: { sector: "MINING", phone: "+260977123456" },
      }),
    };
    const broken: Enricher = {
      key: "b",
      run: async () => {
        throw new Error("boom");
      },
    };
    let sawTown: unknown;
    const reader: Enricher = {
      key: "c",
      run: async (l) => {
        sawTown = l.enrichment.town?.value;
        return { enrichment: { town: { value: "Ndola", at: "t2" } }, fill: { sector: "BANKING" } };
      },
    };
    const patch = await runEnrichers([found, broken, reader], lead(), ctx);
    expect(sawTown).toBe("Kitwe");
    expect(patch).toEqual({
      enrichment: { town: { value: "Kitwe", at: "t" } },
      fill: { sector: "MINING", phone: "+260977123456" },
      failedEnrichers: ["b"],
    });
  });

  it("logs a failed enricher through the runner without failing the step", async () => {
    const steps: Steps = {
      ...NO_DB_STEPS,
      enrich: {
        name: "enrich",
        timeoutMs: 1000,
        run: async (l, c) =>
          runEnrichers(
            [
              {
                key: "tender-document",
                run: async () => {
                  throw new Error("pdf");
                },
              },
            ],
            l,
            c,
          ),
      },
    };
    expect((await runSteps(lead(), base, steps)).failures).toEqual([
      { step: "enrich", error: "Enricher tender-document failed and was skipped." },
    ]);
  });
});
