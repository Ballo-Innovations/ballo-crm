// knowledge module - product sheets (E15-02): what each product is, who it is for and its common
// questions. Pure rules: which sections are written, and how a search ranks the sheets.
// Nothing here writes text: a section nobody filled in is "Not written yet", never invented.

import { withArticle } from "@/modules/industry/service";

export type SpecRow = { name: string; value: string };
export type Faq = { question: string; answer: string };

export type SheetContent = {
  summary: string;
  audience: string;
  benefits: string[];
  specs: SpecRow[];
  sla: string;
  prerequisites: string;
  availability: string;
  faqs: Faq[];
};

export type SectionKey = keyof SheetContent;

/** The sheet's sections, in the order the sheet shows them. */
export const SHEET_SECTIONS: readonly { key: SectionKey; label: string }[] = [
  { key: "summary", label: "What it is" },
  { key: "audience", label: "Who it is for" },
  { key: "benefits", label: "Benefits" },
  { key: "specs", label: "Technical specs" },
  { key: "sla", label: "Service level" },
  { key: "prerequisites", label: "Prerequisites" },
  { key: "availability", label: "Availability and coverage" },
  { key: "faqs", label: "Common questions" },
];

export const EMPTY_SHEET: SheetContent = {
  summary: "",
  audience: "",
  benefits: [],
  specs: [],
  sla: "",
  prerequisites: "",
  availability: "",
  faqs: [],
};

export function isSectionWritten(content: SheetContent, key: SectionKey): boolean {
  const value = content[key];
  return Array.isArray(value) ? value.length > 0 : value.trim().length > 0;
}

/** How much of the sheet is written: "5 of 8", and which sections are still missing. */
export function completeness(content: SheetContent): {
  done: number;
  total: number;
  missing: string[];
} {
  const missing = SHEET_SECTIONS.filter((s) => !isSectionWritten(content, s.key)).map(
    (s) => s.label,
  );
  return { done: SHEET_SECTIONS.length - missing.length, total: SHEET_SECTIONS.length, missing };
}

/** Spec rows from the stored JSON, keeping only well-formed rows. */
export function specsOf(json: unknown): SpecRow[] {
  if (!Array.isArray(json)) return [];
  return json.flatMap((row) => {
    if (typeof row !== "object" || row === null) return [];
    const { name, value } = row as Record<string, unknown>;
    return typeof name === "string" && typeof value === "string" && name.trim()
      ? [{ name, value }]
      : [];
  });
}

export type SearchableSheet = SheetContent & { code: string; name: string; category: string };

export type SearchHit = {
  code: string;
  name: string;
  score: number;
  where: string;
  snippet: string;
};

/**
 * Where a word may be found and what a match there is worth: the product's own name first,
 * then what it is and who it is for, then its questions, then the fine print.
 */
const WEIGHTS: readonly {
  where: string;
  weight: number;
  text: (s: SearchableSheet) => string[];
}[] = [
  { where: "Name", weight: 50, text: (s) => [s.name] },
  { where: "Code", weight: 40, text: (s) => [s.code] },
  { where: "What it is", weight: 20, text: (s) => [s.summary] },
  { where: "Who it is for", weight: 20, text: (s) => [s.audience] },
  { where: "Category", weight: 15, text: (s) => [s.category] },
  { where: "Benefits", weight: 15, text: (s) => s.benefits },
  { where: "Common questions", weight: 12, text: (s) => s.faqs.map((f) => f.question) },
  { where: "Technical specs", weight: 8, text: (s) => s.specs.map((r) => `${r.name}: ${r.value}`) },
  { where: "Common questions", weight: 5, text: (s) => s.faqs.map((f) => f.answer) },
  { where: "Service level", weight: 5, text: (s) => [s.sla] },
  { where: "Prerequisites", weight: 5, text: (s) => [s.prerequisites] },
  { where: "Availability and coverage", weight: 5, text: (s) => [s.availability] },
];

const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "");

export function searchWords(query: string): string[] {
  return [
    ...new Set(
      norm(query)
        .split(/[^\p{L}\p{N}]+/u)
        .filter((w) => w.length >= 2),
    ),
  ];
}

function snippetAround(text: string, word: string): string {
  const at = norm(text).indexOf(word);
  const start = Math.max(0, at - 50);
  const end = Math.min(text.length, Math.max(at, 0) + 110);
  return `${start > 0 ? "..." : ""}${text.slice(start, end).trim()}${end < text.length ? "..." : ""}`;
}

/**
 * Ranks sheets for a search: every word must appear somewhere on the sheet; each word scores
 * the best place it appears (an exact name scores extra). Ties go by name. The snippet shows
 * the best match in context.
 */
export function searchSheets(sheets: readonly SearchableSheet[], query: string): SearchHit[] {
  const words = searchWords(query);
  if (!words.length) return [];
  const hits: SearchHit[] = [];
  for (const sheet of sheets) {
    let score = 0;
    let best: { weight: number; where: string; snippet: string } | null = null;
    let all = true;
    for (const word of words) {
      let found: { weight: number; where: string; snippet: string } | null = null;
      for (const w of WEIGHTS) {
        const text = w.text(sheet).find((t) => norm(t).includes(word));
        if (text !== undefined && (!found || w.weight > found.weight)) {
          found = { weight: w.weight, where: w.where, snippet: snippetAround(text, word) };
        }
      }
      if (!found) {
        all = false;
        break;
      }
      score += found.weight;
      if (!best || found.weight > best.weight) best = found;
    }
    if (!all || !best) continue;
    if (norm(sheet.name) === norm(query).trim()) score += 100;
    hits.push({
      code: sheet.code,
      name: sheet.name,
      score,
      where: best.where,
      snippet: best.snippet,
    });
  }
  return hits.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
}

// ---------- The sheets list (page review) ----------

export type SheetProgress = {
  /** 0 to 1: the share of sections written, for the small bar. */
  share: number;
  label: string;
  finished: boolean;
  /** What a writer is offered on an unfinished sheet; null when finished or for readers. */
  action: string | null;
};

const isFinished = (c: { done: number; total: number }) => c.total > 0 && c.done >= c.total;

/** How a sheet's progress reads in the list: the bar's share, a short label and the next step. */
export function sheetProgress(c: { done: number; total: number }, canEdit: boolean): SheetProgress {
  const finished = isFinished(c);
  const share = c.total > 0 ? Math.min(1, Math.max(0, c.done / c.total)) : 0;
  const label =
    c.done <= 0
      ? "Not written yet"
      : finished
        ? `All ${c.total} written`
        : `${c.done} of ${c.total} written`;
  const action = !canEdit || finished ? null : c.done <= 0 ? "Write this sheet" : "Write the rest";
  return { share, label, finished, action };
}

/** The line above the list: how many there are, how many are finished and how many are left. */
export function sheetsSummary(
  sheets: readonly { completeness: { done: number; total: number } }[],
  noun: { one: string; many: string },
): string {
  const total = sheets.length;
  const finished = sheets.filter((s) => isFinished(s.completeness)).length;
  if (total === 0) return `No ${noun.many} yet`;
  const what = `${total} ${total === 1 ? noun.one : noun.many}`;
  if (finished === total)
    return total === 1 ? `${what}, fully written` : `${what}, every sheet fully written`;
  if (finished === 0)
    return total === 1 ? `${what}, not fully written yet` : `${what}, none fully written yet`;
  return `${what}: ${finished} fully written, ${total - finished} to finish`;
}

/** What the sheets are for, next to Catalogue and prices when the reader can open it. */
export function sheetsIntro(one: string, catalogue: boolean): string {
  const sheets = `Sheets are what your team and Brutus know about each ${one}: what it is, who it is for and the questions people ask.`;
  return catalogue ? `${sheets} Prices are set in Catalogue and prices.` : sheets;
}

/** What the catalogue is for, and where the rest of what is known about each item goes. */
export function catalogueIntro(one: string, discounts: boolean): string {
  const prices = `Catalogue and prices sets each ${one}'s list price${discounts ? " and how far it may be discounted" : ""}.`;
  return `${prices} What ${withArticle(one)} is and who it is for go in its sheet.`;
}
