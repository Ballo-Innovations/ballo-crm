// playbook module - objection answers and discovery guides (E15-08). Pure rules: which
// objections fit a deal (its products and sector) and a search, and which discovery questions
// a deal's products ask at its stage. Nothing here writes text: an empty guide stays empty.

import type { Stage } from "@prisma/client";
import { type SectorKey } from "@/modules/sectors/types";

export type ObjectionCore = {
  id: string;
  text: string;
  answer: string;
  productCode: string | null;
  sector: SectorKey | null;
};

export type DealContext = { productCodes: readonly string[]; sector: SectorKey | null };

/**
 * An objection fits a deal unless it is tied to something the deal is not: a product the deal
 * does not include, or a sector other than the account's. An untied objection fits every deal.
 */
export function objectionFits(o: ObjectionCore, ctx: DealContext): boolean {
  if (o.productCode && !ctx.productCodes.includes(o.productCode)) return false;
  if (o.sector && o.sector !== ctx.sector) return false;
  return true;
}

/** How specific a fitting objection is: product and sector 3, product 2, sector 1, neither 0. */
export function specificity(o: ObjectionCore): number {
  return (o.productCode ? 2 : 0) + (o.sector ? 1 : 0);
}

const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "");

export function queryWords(query: string): string[] {
  return [
    ...new Set(
      norm(query)
        .split(/[^\p{L}\p{N}]+/u)
        .filter((w) => w.length >= 2),
    ),
  ];
}

/**
 * Objections for a search, best first. Every word must appear in the objection or its answer;
 * a word in the objection itself counts more. With a deal, only fitting objections are kept and
 * the most specific to the deal come first. No words and no deal: everything, alphabetically.
 */
export function matchObjections<T extends ObjectionCore>(
  objections: readonly T[],
  query: string,
  ctx?: DealContext,
): T[] {
  const words = queryWords(query);
  const scored: { o: T; text: number; spec: number }[] = [];
  for (const o of objections) {
    if (ctx && !objectionFits(o, ctx)) continue;
    const text = norm(o.text);
    const answer = norm(o.answer);
    let score = 0;
    let all = true;
    for (const w of words) {
      if (text.includes(w)) score += 2;
      else if (answer.includes(w)) score += 1;
      else {
        all = false;
        break;
      }
    }
    if (!all) continue;
    scored.push({ o, text: score, spec: ctx ? specificity(o) : 0 });
  }
  return scored
    .sort((a, b) => b.spec - a.spec || b.text - a.text || a.o.text.localeCompare(b.o.text))
    .map((s) => s.o);
}

/** Questions from storage: strings only, trimmed, blanks and repeats dropped. */
export function questionsOf(json: unknown): string[] {
  if (!Array.isArray(json)) return [];
  return cleanQuestions(json.filter((q): q is string => typeof q === "string"));
}

export function cleanQuestions(list: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of list) {
    const q = raw.trim();
    const key = norm(q);
    if (!q || seen.has(key)) continue;
    seen.add(key);
    out.push(q);
  }
  return out;
}

export type GuideCore = { id: string; productCode: string; stageKey: Stage; questions: unknown };

export type GuideQuestion = { question: string; guideId: string; productCode: string };

/**
 * The discovery questions for a deal: each of its products' guides for its current stage, in
 * the deal's product order. A question two guides share is asked once, under the first.
 */
export function guideFor(
  guides: readonly GuideCore[],
  productCodes: readonly string[],
  stage: Stage,
): GuideQuestion[] {
  const seen = new Set<string>();
  const out: GuideQuestion[] = [];
  for (const code of productCodes) {
    const guide = guides.find((g) => g.productCode === code && g.stageKey === stage);
    if (!guide) continue;
    for (const question of questionsOf(guide.questions)) {
      const key = norm(question);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ question, guideId: guide.id, productCode: code });
    }
  }
  return out;
}

/** Discovery questions are asked of open deals; a closed deal has no guide. */
export const GUIDE_STAGES: readonly Stage[] = ["QUALIFY", "DISCOVER", "PROPOSE", "NEGOTIATE"];
