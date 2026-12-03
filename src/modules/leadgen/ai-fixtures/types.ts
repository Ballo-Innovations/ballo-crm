// Labelled example sets for the lead engine's AI readers (E13-06). Each example holds the text,
// the right answer (written by a person) and the reply Brutus gave for it, recorded, so CI runs
// them through `acceptExtraction` / `acceptClassification` and the rules fallback with no call.
// `scripts/ai-eval.ts` runs the same examples against live Brutus (never in CI).
// Fictional organisations only (seed rule E10-08).

import type { LeadTriage } from "@prisma/client";

/** en = English, bem = Bemba, nya = Nyanja, mixed = more than one in a message. */
export type Lang = "en" | "bem" | "nya" | "mixed";

/** The `data` of a recorded Brutus reply: whatever it sent, right or wrong. */
export type RecordedData = unknown;

export type ExtractionExample<T> = {
  id: string;
  lang: Lang;
  source: string;
  /** The right values, as written in the source. A field that is not stated is left out. */
  expected: Partial<T>;
  reply: RecordedData;
};

export type ClassificationExample = {
  id: string;
  lang: Lang;
  text: string;
  expected: LeadTriage;
  reply: RecordedData;
};

/** A field as Brutus sends it back. */
export const f = (value: unknown, quote: string) => ({ value, quote });
