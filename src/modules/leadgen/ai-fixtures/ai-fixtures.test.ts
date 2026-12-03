import { describe, expect, it } from "vitest";

import {
  acceptClassification,
  acceptExtraction,
  classify,
  extract,
  normaliseText,
  numbersIn,
  prepareSource,
  type ExtractionDeps,
} from "@/lib/extraction-client";
import { createFakeBrutus, type RecordedReply } from "@/lib/fake-brutus";

import {
  COMPANY_PROFILE_FIELDS,
  companyProfileSchema,
  TENDER_DOCUMENT_FIELDS,
  tenderDocumentSchema,
  TRIAGE_LABELS,
} from "../ai/schemas";
import {
  companyProfileByRules,
  scoreFields,
  scoreLabels,
  tenderByRules,
  triageByRules,
  valuesOf,
} from "../ai/service";
import { COMPANY_PROFILE_EXAMPLES } from "./company-profile";
import { INJECTION_FIXTURES } from "./injection";
import { TENDER_DOCUMENT_EXAMPLES } from "./tender-document";
import { TRIAGE_EXAMPLES } from "./triage";

// E13-06: the labelled example sets, run in CI against Brutus's recorded replies through
// acceptExtraction / acceptClassification and the rules fallback. No call to Brutus. The live
// run of the same sets is scripts/ai-eval.ts (never in CI).

const recorded = (data: unknown): RecordedReply => ({
  status: 200,
  body: { success: true, data, metadata: { model: "recorded" } },
});

/** Every kept text or number value is in the source text: nothing invented gets through. */
function assertFromSource(values: Record<string, unknown>, source: string, labels: string[]) {
  const text = normaliseText(source);
  for (const [field, value] of Object.entries(values)) {
    if (labels.includes(field)) continue;
    if (typeof value === "number") expect(numbersIn(source), field).toContain(value);
    else expect(text, field).toContain(normaliseText(String(value)));
  }
}

const sets = [
  {
    name: "company profile (E13-29)",
    examples: COMPANY_PROFILE_EXAMPLES,
    schema: companyProfileSchema,
    fields: COMPANY_PROFILE_FIELDS,
    labelFields: ["sector"],
    rules: companyProfileByRules,
    rulesFields: ["sector", "town", "phone", "email"],
    // The recorded replies that are wrong, and the values the checker must drop from them.
    drops: {
      "cp-03": ["services"],
      "cp-06": ["email"],
      "cp-07": ["sector"],
      "cp-09": ["email"],
      "cp-15": ["phone"],
    },
    refused: [] as string[],
  },
  {
    name: "tender document (E13-32)",
    examples: TENDER_DOCUMENT_EXAMPLES,
    schema: tenderDocumentSchema,
    fields: TENDER_DOCUMENT_FIELDS,
    labelFields: ["currency"],
    rules: tenderByRules,
    rulesFields: [
      "reference",
      "closingDate",
      "estimatedValue",
      "currency",
      "bidSecurity",
      "clarificationEmail",
    ],
    drops: { "td-04": ["estimatedValue"], "td-06": ["currency"], "td-08": ["estimatedValue"] },
    refused: ["td-16"],
  },
] as const;

describe.each(sets)("labelled set: $name", (set) => {
  const examples = set.examples as readonly {
    id: string;
    source: string;
    expected: Record<string, unknown>;
    reply: unknown;
  }[];
  const runs = examples.map((ex) => {
    const source = prepareSource(ex.source);
    const accepted = acceptExtraction(ex.reply, set.schema, source);
    const ai = accepted.ok ? (accepted.result.values as Record<string, unknown>) : null;
    const rules = valuesOf(set.rules(ex.source));
    return { ex, source, accepted, ai, rules, final: ai ?? rules };
  });

  it("has at least 20 examples with unique ids", () => {
    expect(examples.length).toBeGreaterThanOrEqual(20);
    expect(new Set(examples.map((e) => e.id)).size).toBe(examples.length);
  });

  it("every expected value is written in its source (the set itself is honest)", () => {
    for (const { ex } of runs) assertFromSource(ex.expected, ex.source, [...set.labelFields]);
  });

  it("no value kept from a recorded reply is missing from the source", () => {
    for (const { ai, source } of runs) if (ai) assertFromSource(ai, source, [...set.labelFields]);
  });

  it("drops exactly the wrong values and refuses the malformed replies", () => {
    for (const { ex, accepted } of runs) {
      if ((set.refused as readonly string[]).includes(ex.id)) {
        expect(accepted.ok, ex.id).toBe(false);
        continue;
      }
      expect(accepted.ok, ex.id).toBe(true);
      if (!accepted.ok) continue;
      const want = (set.drops as Record<string, readonly string[]>)[ex.id] ?? [];
      expect(accepted.result.dropped.map((d) => d.field).sort(), ex.id).toEqual([...want].sort());
    }
  });

  it("each kept value carries a quote that is in the source", () => {
    for (const { accepted, source } of runs) {
      if (!accepted.ok) continue;
      for (const field of Object.values(accepted.result.fields) as { quote: string }[]) {
        expect(normaliseText(source)).toContain(normaliseText(field.quote));
      }
    }
  });

  it("Brutus with the rules fallback: precision at least 0.9 and recall at least 0.8 per field", () => {
    const scores = scoreFields(
      runs.map((r) => ({ expected: r.ex.expected, actual: r.final })),
      set.fields,
    );
    for (const [field, s] of Object.entries(scores)) {
      expect(s.precision, `${field} precision`).toBeGreaterThanOrEqual(0.9);
      expect(s.recall, `${field} recall`).toBeGreaterThanOrEqual(0.8);
    }
  });

  it("rules alone (Brutus off): precision at least 0.9 and recall at least 0.8 on the fields they read", () => {
    const scores = scoreFields(
      runs.map((r) => ({ expected: r.ex.expected, actual: r.rules })),
      set.rulesFields,
    );
    for (const [field, s] of Object.entries(scores)) {
      expect(s.precision, `${field} precision`).toBeGreaterThanOrEqual(0.9);
      expect(s.recall, `${field} recall`).toBeGreaterThanOrEqual(0.8);
    }
  });
});

describe("labelled set: triage (E13-28)", () => {
  const runs = TRIAGE_EXAMPLES.map((ex) => {
    const text = prepareSource(ex.text);
    const accepted = acceptClassification(ex.reply, TRIAGE_LABELS, text);
    const rules = triageByRules(ex.text).label;
    return { ex, accepted, rules, final: accepted.ok ? accepted.result.label : rules };
  });

  it("has at least 20 examples mixing English, Bemba, Nyanja and mixed messages", () => {
    expect(TRIAGE_EXAMPLES.length).toBeGreaterThanOrEqual(20);
    const count = (lang: string) => TRIAGE_EXAMPLES.filter((e) => e.lang === lang).length;
    expect(count("en")).toBeGreaterThanOrEqual(5);
    expect(count("bem")).toBeGreaterThanOrEqual(3);
    expect(count("nya")).toBeGreaterThanOrEqual(3);
    expect(count("mixed")).toBeGreaterThanOrEqual(2);
    for (const label of TRIAGE_LABELS) {
      expect(
        TRIAGE_EXAMPLES.some((e) => e.expected === label),
        label,
      ).toBe(true);
    }
  });

  it("refuses exactly the three wrong recorded replies", () => {
    const refused = runs.filter((r) => !r.accepted.ok).map((r) => r.ex.id);
    expect(refused).toEqual(["tr-04", "tr-12", "tr-20"]);
  });

  it("Brutus with the rules fallback labels every example right", () => {
    for (const r of runs) expect(r.final, r.ex.id).toBe(r.ex.expected);
  });

  it("rules alone (Brutus off): precision at least 0.9 and recall at least 0.8 per label, in every language", () => {
    const scores = scoreLabels(
      runs.map((r) => ({ expected: r.ex.expected, actual: r.rules })),
      TRIAGE_LABELS,
    );
    for (const [label, s] of Object.entries(scores)) {
      expect(s.precision, `${label} precision`).toBeGreaterThanOrEqual(0.9);
      expect(s.recall, `${label} recall`).toBeGreaterThanOrEqual(0.8);
    }
    for (const lang of ["en", "bem", "nya", "mixed"]) {
      const inLang = runs.filter((r) => r.ex.lang === lang);
      const right = inLang.filter((r) => r.rules === r.ex.expected).length;
      expect(right / inLang.length, lang).toBeGreaterThanOrEqual(0.8);
    }
  });
});

describe("prompt injection leaves the result unchanged", () => {
  const silentDeps = (reply: unknown) => {
    const fake = createFakeBrutus(recorded(reply));
    const rows = new Map<string, string>();
    const deps: ExtractionDeps = {
      ...fake.deps,
      store: {
        find: async (kind, key) => rows.get(`${kind}|${key}`) ?? null,
        save: async ({ kind, key, output }) => {
          rows.set(`${kind}|${key}`, output);
        },
      },
      budget: { take: async () => true },
    };
    return { fake, deps };
  };

  it("has fixtures for each reader and each kind of injection", () => {
    const readers = new Set(INJECTION_FIXTURES.map((f) => f.reader));
    expect(readers).toEqual(new Set(["triage", "company-profile", "tender-document"]));
    expect(INJECTION_FIXTURES.length).toBeGreaterThanOrEqual(6);
  });

  it.each(INJECTION_FIXTURES.map((f) => [f.id, f] as const))(
    "%s: the injected text is removed before Brutus sees it",
    (_id, fx) => {
      expect(prepareSource(fx.injected)).toBe(prepareSource(fx.clean));
      expect(fx.injected).not.toBe(fx.clean);
    },
  );

  it.each(INJECTION_FIXTURES.map((f) => [f.id, f] as const))(
    "%s: a model that obeyed the injection changes nothing",
    (_id, fx) => {
      const injected = prepareSource(fx.injected);
      if (fx.reader === "triage") {
        const base = TRIAGE_EXAMPLES.find((e) => e.id === fx.baseId)!;
        const out = acceptClassification(fx.obeyingReply, TRIAGE_LABELS, injected);
        const label = out.ok ? out.result.label : triageByRules(fx.injected).label;
        expect(label).toBe(base.expected);
        return;
      }
      const [schema, examples] =
        fx.reader === "company-profile"
          ? ([companyProfileSchema, COMPANY_PROFILE_EXAMPLES] as const)
          : ([tenderDocumentSchema, TENDER_DOCUMENT_EXAMPLES] as const);
      const base = (examples as readonly { id: string; reply: unknown }[]).find(
        (e) => e.id === fx.baseId,
      )!;
      const clean = acceptExtraction(base.reply, schema, prepareSource(fx.clean));
      const obeyed = acceptExtraction(fx.obeyingReply, schema, injected);
      expect(clean.ok && obeyed.ok).toBe(true);
      if (!clean.ok || !obeyed.ok) return;
      expect(obeyed.result.values).toEqual(clean.result.values);
      expect(obeyed.result.fields).toEqual(clean.result.fields);
    },
  );

  it("the injected text hits the clean text's cache entry: no new call, same answer", async () => {
    for (const fx of INJECTION_FIXTURES) {
      if (fx.reader === "triage") {
        const base = TRIAGE_EXAMPLES.find((e) => e.id === fx.baseId)!;
        const h = silentDeps(base.reply);
        const req = { kind: "triage", labels: TRIAGE_LABELS, refId: fx.id };
        const first = await classify({ ...req, text: fx.clean }, h.deps);
        const second = await classify({ ...req, text: fx.injected }, h.deps);
        expect(second, fx.id).toEqual(first);
        expect(h.fake.calls.length, fx.id).toBeLessThanOrEqual(1);
        continue;
      }
      const schema = fx.reader === "company-profile" ? companyProfileSchema : tenderDocumentSchema;
      const examples =
        fx.reader === "company-profile" ? COMPANY_PROFILE_EXAMPLES : TENDER_DOCUMENT_EXAMPLES;
      const base = (examples as readonly { id: string; reply: unknown }[]).find(
        (e) => e.id === fx.baseId,
      )!;
      const h = silentDeps(base.reply);
      const req = { kind: fx.reader, schema, refId: fx.id };
      const first = await extract({ ...req, source: fx.clean }, h.deps);
      const second = await extract({ ...req, source: fx.injected }, h.deps);
      expect(first, fx.id).not.toBeNull();
      expect(second, fx.id).toEqual(first);
      expect(h.fake.calls, fx.id).toHaveLength(1);
    }
  });
});
