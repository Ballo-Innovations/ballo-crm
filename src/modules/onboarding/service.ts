// onboarding module - a new organisation's first-run setup (ADR-005).
//
// Pure business logic - no DB access, no I/O. Unit tests live next to this file.

import { currencyName, DEFAULT_CURRENCY, fromMinorUnits, toMinorUnits } from "@/lib/money";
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
import { cleanKpis, isKpiKey, KPI_CATALOGUE, KPI_KEYS, MAX_KPIS } from "@/modules/dashboards/kpis";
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
    "Take every word from what this organisation says about itself, not from a typical one of its kind. A university or college serves students and applicants, not families; a primary school may serve families and parents; a clinic patients; a club members or players. When unsure, use the plainest word that is certainly true of it.",
    `Propose its open pipeline stages, in the order someone moves through them towards the goal (a sale, a membership, an enrolment, a donation...): between ${MIN_OPEN_STAGES} and ${MAX_OPEN_STAGES}, usually four to six. Won and lost are added after them; do not list them, but name them in "won" (the goal reached, for example "Became a member", "Enrolled", "Closed won") and "lost" (for example "Moved on", "Did not enrol", "Closed lost").`,
    `Give each stage a short name this organisation's own people would use (at most 40 characters, each different) and a chance of reaching the goal in percent (1 to 99) that never goes down from one stage to the next. A common start is ${DEFAULT_STAGES.filter(
      (s) => isOpenStage(s.stage),
    )
      .map((s) => `${s.name} ${Math.round(s.probability * 100)}`)
      .join(", ")}.`,
    `Propose between 3 and ${MAX_SETUP_SECTORS} groups (sectors) those it serves fall into, each a short name of at most 40 characters, most important first. For a company selling to businesses the standard ones fit: ${DEFAULT_SECTORS.map((s) => s.name).join(", ")}.`,
    `Propose at most ${MAX_SETUP_PRODUCTS} products, services or programmes it offers (none is fine): a short code (letters and digits, at most 12), a name, a category and a typical annual price (0 when free) in ${currencyName(profile.currency ?? DEFAULT_CURRENCY)} (${profile.currency ?? DEFAULT_CURRENCY}).`,
    `Propose at most ${MAX_SETUP_FIELDS} custom fields this organisation would want to keep that a CRM does not have already (none is fine), each on ACCOUNT, CONTACT, LEAD or OPPORTUNITY, with a label of at most 60 characters and a type of TEXT, NUMBER, DATE, BOOLEAN (yes or no) or SELECT (SELECT lists its choices, two or more). A football club might keep a player's date of birth and age group; a church a member's baptism date.`,
    `Pick between 3 and ${MAX_KPIS} figures for its dashboard, most important first, as "kpis". Prefer figures built from the setup you are proposing, because they show this organisation its own work: "stage:<one of your stage names>" (how many are at that stage now), "group:<one of your group names>" (how many it serves in that group) or "offer:<one of your product codes>" (how many are open for that offering). You may mix in general figures from: ${KPI_KEYS.map((k) => `${k} (${KPI_CATALOGUE[k].about.toLowerCase()})`).join("; ")}.`,
    ...draftRulesPromptLines(),
    ...profilePromptLines(),
    "",
    "Reply with JSON only, no other text, in exactly this shape:",
    '{"stages":[{"name":"...","probability":10}],"won":"...","lost":"...","sectors":["..."],"products":[{"code":"...","name":"...","category":"...","pricePerYear":0}],"kpis":["stage:...","newLeads","group:..."],"customFields":[{"entity":"CONTACT","label":"...","type":"SELECT","options":["...","..."]}],"rules":[{"has":["..."],"recommend":"...","probability":40,"reason":"..."}],"profile":{"serves":"BOTH","goalUnit":null,"kind":"...","base":"custom","nouns":{"account":{"one":"...","many":"..."}},"labels":{"tier":{"TIER1":"..."}},"off":["..."]}}',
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
  const figures = acceptFigures(json.kpis, {
    stages: proposed.map((p) => p.name),
    groups: Array.isArray(sectors) ? (sectors as string[]) : [],
    products: products.flatMap((p) =>
      isRecord(p) && typeof p.code === "string" && typeof p.name === "string"
        ? [{ code: p.code, name: p.name }]
        : [],
    ),
  });
  const parsed = setupSchema.safeParse({
    stages,
    sectors,
    customFields: acceptDraftFields(json.customFields),
    // E21-03: figures from the catalogue; none left means the pack's default.
    ...(cleanKpis(json.kpis).length ? { kpis: cleanKpis(json.kpis) } : {}),
    // And the ones built from this setup's own stages, groups and offerings.
    ...(figures.some((f) => !isKpiKey(f)) ? { figures } : {}),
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

/** What a figure built from the setup may name. */
export type FigureNames = {
  stages: readonly string[];
  groups: readonly string[];
  products: readonly { code: string; name: string }[];
};

const sameText = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * The dashboard figures in a setup reply, in order: catalogue keys, and figures built from the
 * setup that name one of its own open stages, groups or products. One that names anything else
 * is dropped (Brutus cannot invent a figure about something that is not set up). At most six.
 */
export function acceptFigures(raw: unknown, names: FigureNames): string[] {
  if (!Array.isArray(raw)) return [];
  const kept: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    let figure: string | null = null;
    const m = item.trim().match(/^(stage|group|sector|offer|product):\s*(.+)$/i);
    if (isKpiKey(item.trim())) figure = item.trim();
    else if (m) {
      const type = m[1]!.toLowerCase();
      const ref = m[2]!.trim();
      if (type === "stage") {
        const hit = names.stages.find((x) => sameText(x, ref));
        if (hit) figure = `stage:${hit}`;
      } else if (type === "group" || type === "sector") {
        const hit = names.groups.find((x) => sameText(x, ref));
        if (hit) figure = `group:${hit}`;
      } else {
        const hit = names.products.find((p) => sameText(p.code, ref) || sameText(p.name, ref));
        if (hit) figure = `offer:${hit.code}`;
      }
    }
    if (figure && !kept.includes(figure)) kept.push(figure);
    if (kept.length === MAX_KPIS) break;
  }
  return kept;
}

/**
 * A setup in the shape Brutus replies in, so it can be handed back for a change. Rules are left
 * out: they are proposed afresh, since they name products that may change.
 */
export function setupAsReply(setup: Setup, currency: string = DEFAULT_CURRENCY): unknown {
  const open = setup.stages.filter((s) => s.stage !== WON_STAGE && s.stage !== LOST_STAGE);
  const named = (key: string) => setup.stages.find((s) => s.stage === key)?.name;
  const v = setup.profile?.vocabulary ?? {};
  return {
    stages: open.map((s) => ({ name: s.name, probability: Math.round(s.probability * 100) })),
    won: named(WON_STAGE),
    lost: named(LOST_STAGE),
    sectors: setup.sectors ?? [],
    products: setup.products.map((p) => ({
      code: p.code,
      name: p.name,
      category: p.category,
      pricePerYear: fromMinorUnits(p.listPrice, currency),
    })),
    kpis: setup.figures ?? setup.kpis ?? [],
    customFields: setup.customFields ?? [],
    ...(setup.profile
      ? {
          profile: {
            serves: setup.profile.serves,
            goalUnit: setup.profile.goalUnit ?? null,
            kind: v.kind,
            base: setup.profile.pack,
            nouns: v.nouns ?? {},
            labels: v.labels ?? {},
            off: setup.profile.disabledFeatures,
          },
        }
      : {}),
  };
}

/** The most website text Brutus is given. */
export const MAX_SITE_TEXT = 9000;

/**
 * What Brutus is asked when the admin wants a change, or when their website has been read: the
 * setup so far, what they said and the site's text. It sends the whole setup back, changed.
 */
export function buildRevisePrompt(input: {
  profile: BusinessProfile;
  setup: Setup;
  ask?: string;
  site?: { host: string; text: string };
}): string {
  const base = buildSetupPrompt(input.profile).split("\n");
  const shape = base.slice(-2);
  return [
    ...base.slice(0, -3),
    "",
    "This is the setup so far, in the reply shape:",
    JSON.stringify(setupAsReply(input.setup, input.profile.currency ?? DEFAULT_CURRENCY)),
    ...(input.site
      ? [
          "",
          `This is text from its website (${input.site.host}). Use it to correct the setup: its real programmes, services or products, the groups it serves and the words it uses. Use only what the text says.`,
          '"""',
          input.site.text.slice(0, MAX_SITE_TEXT),
          '"""',
        ]
      : []),
    ...(input.ask
      ? [
          "",
          "The organisation's admin now says:",
          `"${input.ask.replace(/"/g, "'")}"`,
          "Do what they ask. A word they give for something replaces yours everywhere it appears (menu nouns included). Keep everything they did not mention exactly as it is.",
        ]
      : []),
    "",
    'Send back the whole setup, changed, and add "say": one short plain sentence to the admin (no numbers) answering them if they asked a question, else an empty string.',
    ...shape,
  ].join("\n");
}

/** One short plain sentence from Brutus, or none: no markup, links, amounts or percentages. */
export function cleanSay(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const text = raw
    .replace(/[*_`<>{}[\]|\\]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!text || text.length > 240) return undefined;
  if (/https?:|www\.|%|\d{3,}/i.test(text)) return undefined;
  if ((text.match(/[.!?](\s|$)/g) ?? []).length > 3) return undefined;
  return text;
}

/**
 * `acceptSetupReply` for the setup chat: the setup, plus Brutus's sentence when it passes
 * `cleanSay`. The text is JSON `{ setup, say? }`.
 */
export function acceptChatReply(
  reply: string,
  currency: string = DEFAULT_CURRENCY,
  description: string = "",
): ReplyCheck {
  const checked = acceptSetupReply(reply, currency, description);
  if (!checked.ok) return checked;
  const json = extractJson(reply);
  const say = isRecord(json) ? cleanSay(json.say) : undefined;
  return {
    ok: true,
    text: JSON.stringify({ setup: JSON.parse(checked.text), ...(say ? { say } : {}) }),
  };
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
