// assist module - the report builder in words with Brutus (design system, "AI input modes on
// forms"). Brutus reads the request into the builder's own vocabulary through crm-extract; every
// value is checked against the text (acceptExtraction) and laid over the rules' reading, which is
// what runs when Brutus is off, out of allowance or fails.

import "server-only";

import { createHash } from "node:crypto";
import { z } from "zod";

import type { ExtractionDeps } from "@/lib/extraction-client";
import { extractStructured } from "@/lib/llm";
import type { RbacUser } from "@/lib/rbac";
import { getIndustryView } from "@/modules/industry/queries";
import { checkDefinition } from "@/modules/reports/service";
import { REPORT_SOURCES, type ReportDefinition } from "@/modules/reports/types";

import {
  applyReportAi,
  reportFromWords,
  reportVocabulary,
  FUTURE_ANSWER,
  type ReportAi,
  type WordsResult,
} from "./report-words";

const tuple = (xs: string[]) => xs as [string, ...string[]];

function reportSchema() {
  const v = reportVocabulary();
  return z.object({
    source: z.enum(REPORT_SOURCES).describe("What the report is about").optional(),
    groupBy: z
      .enum(tuple(v.groupBy))
      .describe("The field to group by, when the text says by or per")
      .optional(),
    measure: z
      .enum(["count", "sum", "avg"])
      .describe("Count records, total, or average")
      .optional(),
    measureField: z
      .enum(tuple(v.measureField))
      .describe("The number or money field to total or average")
      .optional(),
    view: z
      .enum(["table", "bar", "line"])
      .describe("How to show it, only when the text says")
      .optional(),
    choices: z
      .array(z.enum(tuple(v.choices)))
      .describe("Filters on a choice field as field=VALUE")
      .optional(),
    atLeast: z.number().describe("A minimum amount the text gives").optional(),
    atMost: z.number().describe("A maximum amount the text gives").optional(),
  });
}

export async function reportFromWordsWithBrutus(
  user: RbacUser,
  text: string,
  base: ReportDefinition | null,
  deps: Partial<ExtractionDeps> = {},
): Promise<WordsResult & { source: "brutus" | "rules" }> {
  // Page review: the organisation's own words for its records are read and answered in.
  const { vocabulary } = await getIndustryView(user.organisationId);
  const rules = reportFromWords(text, base, vocabulary);
  const refId = `assist:report:${createHash("sha256").update(text).digest("hex").slice(0, 16)}`;
  const out = await extractStructured(
    user.organisationId,
    { kind: "assist-report", schema: reportSchema(), source: text, refId },
    deps,
  );
  // E21-08: the future is never a report, whatever Brutus reads into it.
  if (rules.cannot === FUTURE_ANSWER) return { ...rules, source: "rules" };
  if (out && Object.keys(out.values).length > 0) {
    const merged = applyReportAi(rules, out.values as ReportAi, base, vocabulary);
    if (checkDefinition(merged.definition).length === 0) {
      return { ...merged, cannot: undefined, source: "brutus" };
    }
  }
  return { ...rules, source: "rules" };
}
