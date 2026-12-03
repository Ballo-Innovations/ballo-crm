// Runs the lead engine's labelled example sets (src/modules/leadgen/ai-fixtures) against LIVE
// Brutus and reports precision and recall per field and per label (E13-06). Never run by the
// tests or CI: it spends real Brutus calls. CI runs the same sets against recorded replies.
//
//   BRUTUS_API_URL=... BRUTUS_API_KEY=... pnpm tsx scripts/ai-eval.ts [company|tender|triage]
//
// Each result goes through the same checker the app uses (acceptExtraction /
// acceptClassification), so the numbers are what a user would see. A null answer (error,
// timeout, refused reply) counts as missing, and the rules fallback is reported beside it.

import {
  classify,
  extract,
  type ExtractionDeps,
  type ExtractionSchema,
} from "../src/lib/extraction-client";
import type { Transport } from "../src/lib/narrative-client";
import {
  COMPANY_PROFILE_FIELDS,
  COMPANY_PROFILE_KIND,
  companyProfileSchema,
  TENDER_DOCUMENT_FIELDS,
  TENDER_DOCUMENT_KIND,
  tenderDocumentSchema,
  TRIAGE_KIND,
  TRIAGE_LABELS,
} from "../src/modules/leadgen/ai/schemas";
import {
  companyProfileByRules,
  scoreFields,
  scoreLabels,
  tenderByRules,
  triageByRules,
  valuesOf,
  type FieldScore,
} from "../src/modules/leadgen/ai/service";
import {
  COMPANY_PROFILE_EXAMPLES,
  TENDER_DOCUMENT_EXAMPLES,
  TRIAGE_EXAMPLES,
} from "../src/modules/leadgen/ai-fixtures";

const out = (line = "") => process.stdout.write(`${line}\n`);

const transport: Transport = async ({ url, apiKey, body, timeoutMs }) => {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
};

function deps(): ExtractionDeps {
  return {
    env: { url: process.env.BRUTUS_API_URL, apiKey: process.env.BRUTUS_API_KEY },
    transport,
    // No cache: every example is a fresh call.
    store: { find: async () => null, save: async () => {} },
    budget: { take: async () => true },
    warn: (message) => out(`  ${message}`),
    timeoutMs: 30_000,
  };
}

function table(title: string, ai: Record<string, FieldScore>, rules: Record<string, FieldScore>) {
  const pct = (n: number) => `${Math.round(n * 100)}%`.padStart(5);
  out(`\n${title}`);
  out(
    `${"field".padEnd(20)} ${"brutus P".padStart(9)} ${"brutus R".padStart(9)}   ${"rules P".padStart(8)} ${"rules R".padStart(8)}`,
  );
  for (const [field, s] of Object.entries(ai)) {
    const r = rules[field]!;
    out(
      `${field.padEnd(20)} ${pct(s.precision).padStart(9)} ${pct(s.recall).padStart(9)}   ${pct(r.precision).padStart(8)} ${pct(r.recall).padStart(8)}`,
    );
  }
}

async function runExtraction(
  name: string,
  kind: string,
  schema: ExtractionSchema,
  fields: readonly string[],
  examples: readonly { id: string; source: string; expected: Record<string, unknown> }[],
  rules: (text: string) => Readonly<Record<string, { value: unknown } | undefined>>,
) {
  const rows: {
    expected: Record<string, unknown>;
    ai: Record<string, unknown>;
    rules: Record<string, unknown>;
  }[] = [];
  for (const ex of examples) {
    const got = await extract({ kind, schema, source: ex.source, refId: ex.id }, deps());
    if (got && got.dropped.length)
      out(`  ${ex.id}: dropped ${got.dropped.map((d) => `${d.field} (${d.reason})`).join(", ")}`);
    rows.push({
      expected: ex.expected,
      ai: got ? (got.values as Record<string, unknown>) : {},
      rules: valuesOf(rules(ex.source)),
    });
  }
  table(
    name,
    scoreFields(
      rows.map((r) => ({ expected: r.expected, actual: r.ai })),
      fields,
    ),
    scoreFields(
      rows.map((r) => ({ expected: r.expected, actual: r.rules })),
      fields,
    ),
  );
}

async function runTriage() {
  const rows: {
    expected: (typeof TRIAGE_LABELS)[number];
    ai: (typeof TRIAGE_LABELS)[number] | null;
    rules: (typeof TRIAGE_LABELS)[number];
  }[] = [];
  for (const ex of TRIAGE_EXAMPLES) {
    const got = await classify(
      { kind: TRIAGE_KIND, labels: TRIAGE_LABELS, text: ex.text, refId: ex.id },
      deps(),
    );
    if (got?.label !== ex.expected)
      out(`  ${ex.id} (${ex.lang}): expected ${ex.expected}, Brutus ${got?.label ?? "none"}`);
    rows.push({
      expected: ex.expected,
      ai: got?.label ?? null,
      rules: triageByRules(ex.text).label,
    });
  }
  table(
    "triage (per label)",
    scoreLabels(
      rows.map((r) => ({ expected: r.expected, actual: r.ai })),
      TRIAGE_LABELS,
    ),
    scoreLabels(
      rows.map((r) => ({ expected: r.expected, actual: r.rules })),
      TRIAGE_LABELS,
    ),
  );
}

async function main() {
  if (!process.env.BRUTUS_API_URL || !process.env.BRUTUS_API_KEY) {
    out("Set BRUTUS_API_URL and BRUTUS_API_KEY to run against live Brutus.");
    process.exitCode = 1;
    return;
  }
  const only = process.argv[2];
  if (!only || only === "company") {
    await runExtraction(
      "company profile",
      COMPANY_PROFILE_KIND,
      companyProfileSchema,
      COMPANY_PROFILE_FIELDS,
      COMPANY_PROFILE_EXAMPLES,
      companyProfileByRules,
    );
  }
  if (!only || only === "tender") {
    await runExtraction(
      "tender document",
      TENDER_DOCUMENT_KIND,
      tenderDocumentSchema,
      TENDER_DOCUMENT_FIELDS,
      TENDER_DOCUMENT_EXAMPLES,
      tenderByRules,
    );
  }
  if (!only || only === "triage") await runTriage();
}

void main();
