// onboarding module - a new organisation's first-run setup (ADR-005).
//
// Pure business logic - no DB access, no I/O. Unit tests live next to this file.

import { currencyName, DEFAULT_CURRENCY, toMinorUnits } from "@/lib/money";
import { acceptDraftRules, draftRulesPromptLines } from "@/modules/intelligence/rules/service";
import { isOpenStage } from "@/modules/pipeline/service";
import {
  DEFAULT_STAGES,
  MAX_OPEN_STAGES,
  LOST_STAGE,
  MIN_OPEN_STAGES,
  WON_STAGE,
  type StageRow,
} from "@/modules/pipeline/types";
import { DEFAULT_SECTORS } from "@/modules/sectors/types";
import { defInputSchema, type DefInput } from "@/modules/customfields/types";
import { cleanKpis, KPI_CATALOGUE, KPI_KEYS, MAX_KPIS } from "@/modules/dashboards/kpis";
import { DEFAULT_PACK } from "@/modules/industry/packs";
import { wordSchema } from "@/modules/industry/types";
import { acceptProfile, profilePromptLines, templateProfile } from "@/modules/industry/profile";
import {
  packFor,
  packStages,
  resolveVocabulary,
  vocabularyPromptLine,
} from "@/modules/industry/service";

import {
  MAX_SETUP_PRODUCTS,
  MAX_SETUP_FIELDS,
  MAX_SETUP_SECTORS,
  setupSchema,
  type BusinessProfile,
  type Setup,
} from "./types";

/**
 * The setup every organisation starts from, and what is shown when Brutus cannot help. For an
 * industry pack other than B2B (E20-08) it is the pack's stages and sectors.
 */
export function templateSetup(pack: string = DEFAULT_PACK): Setup {
  const profile = {
    pack: packFor(pack).key,
    serves: packFor(pack).serves,
    goalUnit: null,
    vocabulary: {},
    disabledFeatures: [...packFor(pack).disabledFeatures],
  };
  if (pack !== DEFAULT_PACK && packFor(pack).key === pack) {
    const p = packFor(pack);
    return { stages: packStages(p), sectors: [...p.sectors], products: [], rules: [], profile };
  }
  return {
    stages: DEFAULT_STAGES.map((s) => ({ ...s })),
    sectors: DEFAULT_SECTORS.map((s) => s.name),
    products: [],
    rules: [],
    profile,
  };
}

/**
 * The stage list after taking proposed open stages (E12-17): the proposed ones in order, then
 * won and lost as they are. A proposed name that matches a standard stage (ignoring case) keeps
 * that stage's key; the others are new stages and get a key when saved.
 */
export function stagesFromProposal(
  proposed: readonly { name: string; probability: number }[],
): StageRow[] {
  const byName = new Map(DEFAULT_STAGES.map((s) => [s.name.toLowerCase(), s.stage]));
  const used = new Set<string>();
  const open = proposed.map((p) => {
    const match = byName.get(p.name.trim().toLowerCase());
    const stage = match && isOpenStage(match) && !used.has(match) ? match : null;
    if (stage) used.add(stage);
    return { stage, name: p.name, probability: p.probability };
  });
  const closed = DEFAULT_STAGES.filter((s) => !isOpenStage(s.stage)).map((s) => ({ ...s }));
  return [...open, ...closed];
}

/**
 * What Brutus is asked. It proposes the open stages (names, order and probabilities), the
 * sectors the company sells into (E12-15) and products; it is told the exact JSON to send back,
 * and `acceptSetupReply` holds it to that.
 */
export function buildSetupPrompt(profile: BusinessProfile): string {
  const pack = profile.pack && profile.pack !== DEFAULT_PACK ? packFor(profile.pack) : null;
  return [
    ...(pack
      ? [
          "You are setting up a CRM for an organisation.",
          vocabularyPromptLine(resolveVocabulary(pack.key)),
        ]
      : [
          "You are setting up a CRM for an organisation. It may sell to other businesses, or it may be a church, school, club, clinic, charity, agency or anything else: fit everything to what it is.",
        ]),
    `Organisation: ${profile.company}`,
    `What it does and for whom: ${profile.industry}`,
    "",
    "Propose the journey the people or organisations it serves go through, the groups they fall into and a starter list of what it offers.",
    `Propose its open pipeline stages, in the order someone moves through them towards the goal (a sale, a membership, an enrolment, a donation...): between ${MIN_OPEN_STAGES} and ${MAX_OPEN_STAGES}, usually four to six. Won and lost are added after them; do not list them, but name them in "won" (the goal reached, for example "Became a member", "Enrolled", "Closed won") and "lost" (for example "Moved on", "Did not enrol", "Closed lost").`,
    `Give each stage a short name this organisation's own people would use (at most 40 characters, each different) and a chance of reaching the goal in percent (1 to 99) that never goes down from one stage to the next. A common start is ${DEFAULT_STAGES.filter(
      (s) => isOpenStage(s.stage),
    )
      .map((s) => `${s.name} ${Math.round(s.probability * 100)}`)
      .join(", ")}.`,
    `Propose between 3 and ${MAX_SETUP_SECTORS} groups (sectors) those it serves fall into, each a short name of at most 40 characters, most important first. For a company selling to businesses the standard ones fit: ${DEFAULT_SECTORS.map((s) => s.name).join(", ")}.`,
    `Propose at most ${MAX_SETUP_PRODUCTS} products, services or programmes it offers (none is fine): a short code (letters and digits, at most 12), a name, a category and a typical annual price (0 when free) in ${currencyName(profile.currency ?? DEFAULT_CURRENCY)} (${profile.currency ?? DEFAULT_CURRENCY}).`,
    `Propose at most ${MAX_SETUP_FIELDS} custom fields this organisation would want to keep that a CRM does not have already (none is fine), each on ACCOUNT, CONTACT, LEAD or OPPORTUNITY, with a label of at most 60 characters and a type of TEXT, NUMBER, DATE, BOOLEAN (yes or no) or SELECT (SELECT lists its choices, two or more). A football club might keep a player's date of birth and age group; a church a member's baptism date.`,
    `Pick between 3 and ${MAX_KPIS} figures for its dashboard, most important first, from: ${KPI_KEYS.map((k) => `${k} (${KPI_CATALOGUE[k].about.toLowerCase()})`).join("; ")}.`,
    ...draftRulesPromptLines(),
    ...profilePromptLines(),
    "",
    "Reply with JSON only, no other text, in exactly this shape:",
    '{"stages":[{"name":"...","probability":10}],"won":"...","lost":"...","sectors":["..."],"products":[{"code":"...","name":"...","category":"...","pricePerYear":0}],"kpis":["newLeads","..."],"customFields":[{"entity":"CONTACT","label":"...","type":"SELECT","options":["...","..."]}],"rules":[{"has":["..."],"recommend":"...","probability":40,"reason":"..."}],"profile":{"serves":"BOTH","goalUnit":null,"kind":"...","base":"custom","nouns":{"account":{"one":"...","many":"..."}},"labels":{"tier":{"TIER1":"..."}},"off":["..."]}}',
  ].join("\n");
}

type ReplyCheck = { ok: true; text: string } | { ok: false; reason: string };

/** The first JSON object in a reply, ignoring a code fence or words around it. */
function extractJson(reply: string): unknown {
  const start = reply.indexOf("{");
  const end = reply.lastIndexOf("}");
  if (start < 0 || end <= start) return undefined;
  try {
    return JSON.parse(reply.slice(start, end + 1));
  } catch {
    return undefined;
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * Checks a Brutus reply and turns it into a setup, as JSON text (the form the narrative cache
 * keeps). Brutus only proposes the open stages and products: won and lost stay as they are,
 * percentages become probabilities and prices become minor units of the organisation's
 * currency (E12-16). Anything that does not then pass `setupSchema` (the same rules a person's
 * own entries must pass) is rejected, and the caller shows the template instead.
 */
export function acceptSetupReply(
  reply: string,
  currency: string = DEFAULT_CURRENCY,
  description: string = "",
): ReplyCheck {
  const json = extractJson(reply);
  if (!isRecord(json)) return { ok: false, reason: "not JSON" };
  if (!Array.isArray(json.stages)) return { ok: false, reason: "no stages" };

  const proposed: { name: string; probability: number }[] = [];
  for (const row of json.stages) {
    if (!isRecord(row) || typeof row.name !== "string") return { ok: false, reason: "bad stage" };
    proposed.push({
      name: row.name.trim(),
      probability: typeof row.probability === "number" ? row.probability / 100 : Number.NaN,
    });
  }
  const stages = stagesFromProposal(proposed).map((row) => {
    // E20-12: the organisation's own names for reaching the goal and for not reaching it.
    const own = row.stage === WON_STAGE ? json.won : row.stage === LOST_STAGE ? json.lost : null;
    const name = wordSchema.safeParse(own);
    return name.success ? { ...row, name: name.data } : row;
  });

  const seen = new Set<string>();
  const products: unknown[] = [];
  for (const row of Array.isArray(json.products) ? json.products : []) {
    if (!isRecord(row)) return { ok: false, reason: "bad product" };
    const code = String(row.code ?? "")
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, "")
      .slice(0, 12);
    if (seen.has(code)) continue;
    seen.add(code);
    const price = typeof row.pricePerYear === "number" ? row.pricePerYear : Number.NaN;
    products.push({
      code,
      name: row.name,
      category: row.category,
      listPrice: toMinorUnits(price, currency),
    });
    if (products.length === MAX_SETUP_PRODUCTS) break;
  }

  // Sectors (E12-15): names only. Left out, the standard list stands; sent, they must pass the
  // same rules as an admin's own list, or the whole reply falls back to the template.
  let sectors: unknown = templateSetup().sectors;
  if (json.sectors !== undefined) {
    if (!Array.isArray(json.sectors)) return { ok: false, reason: "bad sectors" };
    const names: string[] = [];
    for (const name of json.sectors) {
      if (typeof name !== "string") return { ok: false, reason: "bad sector" };
      const clean = name.trim();
      if (clean && !names.some((n) => n.toLowerCase() === clean.toLowerCase())) names.push(clean);
    }
    sectors = names.slice(0, MAX_SETUP_SECTORS);
  }

  // Recommendation rules (E12-20): only ones naming the products above survive.
  const drafted = acceptDraftRules(
    json.rules,
    products.flatMap((p) =>
      isRecord(p) && typeof p.code === "string" && typeof p.category === "string"
        ? [{ code: p.code, category: p.category.trim() }]
        : [],
    ),
  );
  if (!drafted.ok) return { ok: false, reason: drafted.reason };

  // E20-12: the profile never sinks the setup; its bad parts are dropped, a missing one is the
  // matched pack's.
  const profile =
    json.profile === undefined
      ? templateProfile(description)
      : acceptProfile(json.profile, description);
  const parsed = setupSchema.safeParse({
    stages,
    sectors,
    customFields: acceptDraftFields(json.customFields),
    // E21-03: figures from the catalogue only; none left means the pack's default.
    ...(cleanKpis(json.kpis).length ? { kpis: cleanKpis(json.kpis) } : {}),
    products,
    rules: drafted.rules,
    profile,
  });
  if (!parsed.success) {
    return { ok: false, reason: parsed.error.issues[0]?.message ?? "invalid setup" };
  }
  return { ok: true, text: JSON.stringify(parsed.data) };
}

/**
 * E21-04: the custom fields in a setup reply. Each must pass the custom field schema; a bad one
 * or a repeat (same record type and name) is dropped, never the whole setup. At most 8.
 */
export function acceptDraftFields(raw: unknown): DefInput[] {
  if (!Array.isArray(raw)) return [];
  const kept: DefInput[] = [];
  for (const row of raw) {
    const field = defInputSchema.safeParse(row);
    if (!field.success) continue;
    const f = field.data;
    const same = (k: DefInput) =>
      k.entity === f.entity && k.label.toLowerCase() === f.label.toLowerCase();
    if (kept.some(same)) continue;
    kept.push({ ...f, options: f.type === "SELECT" ? f.options : [] });
    if (kept.length === MAX_SETUP_FIELDS) break;
  }
  return kept;
}

/** The longest description Brutus is given (the same limit as step 1). */
export const MAX_DESCRIPTION = 600;

/**
 * E20-16: the description for a re-draft, with the admin's note to Brutus added ("we also run a
 * tuck shop"). Null when the two together are longer than a description may be.
 */
export function withCorrection(description: string, note: string): string | null {
  const clean = note.trim();
  if (!clean) return description;
  const text = `${description}\nAlso: ${clean}`;
  return text.length > MAX_DESCRIPTION ? null : text;
}
