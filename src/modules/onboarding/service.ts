// onboarding module - a new organisation's first-run setup (ADR-005).
//
// Pure business logic - no DB access, no I/O. Unit tests live next to this file.

import type { Stage } from "@prisma/client";

import { DEFAULT_STAGE_CONFIG } from "@/modules/pipeline/service";
import { OPEN_STAGES, type StageSetting } from "@/modules/pipeline/types";

import { MAX_SETUP_PRODUCTS, setupSchema, type BusinessProfile, type Setup } from "./types";

/** The setup every organisation starts from, and what is shown when Brutus cannot help. */
export function templateSetup(): Setup {
  return { stages: Object.values(DEFAULT_STAGE_CONFIG), products: [] };
}

/**
 * What Brutus is asked. It names and weights the four open stages and proposes products; it is
 * told the exact JSON to send back, and `acceptSetupReply` holds it to that.
 */
export function buildSetupPrompt(profile: BusinessProfile): string {
  return [
    "You are setting up a B2B sales CRM for a company.",
    `Company: ${profile.company}`,
    `What it sells and to whom: ${profile.industry}`,
    "",
    "Propose its sales pipeline and a starter product list.",
    `The pipeline has up to four open stages, in this order, identified by these keys: ${OPEN_STAGES.join(", ")}.`,
    "Give each stage you keep a short name this company's sales team would use (at most 40 characters) and a win probability in percent (1 to 99) that never goes down from one stage to the next. Keep at least two stages; leave out a stage only if this kind of sale does not need it.",
    `Propose at most ${MAX_SETUP_PRODUCTS} products or services it sells: a short code (letters and digits, at most 12), a name, a category and a typical annual price in Zambian kwacha.`,
    "",
    "Reply with JSON only, no other text, in exactly this shape:",
    '{"stages":[{"stage":"QUALIFY","name":"...","probability":10}],"products":[{"code":"...","name":"...","category":"...","pricePerYear":0}]}',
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
 * keeps). Brutus only shapes the open stages and proposes products: won and lost stay as they
 * are, an open stage it leaves out is switched off, percentages become probabilities and kwacha
 * become whole ngwee. Anything that does not then pass `setupSchema` (the same rules a person's
 * own entries must pass) is rejected, and the caller shows the template instead.
 */
export function acceptSetupReply(reply: string): ReplyCheck {
  const json = extractJson(reply);
  if (!isRecord(json)) return { ok: false, reason: "not JSON" };
  if (!Array.isArray(json.stages)) return { ok: false, reason: "no stages" };

  const proposed = new Map<Stage, { name: unknown; probability: unknown }>();
  for (const row of json.stages) {
    if (!isRecord(row) || typeof row.stage !== "string") return { ok: false, reason: "bad stage" };
    if (!(OPEN_STAGES as readonly string[]).includes(row.stage)) {
      return { ok: false, reason: `unknown stage ${row.stage}` };
    }
    proposed.set(row.stage as Stage, { name: row.name, probability: row.probability });
  }
  const stages: StageSetting[] = Object.values(DEFAULT_STAGE_CONFIG).map((standard) => {
    if (!(OPEN_STAGES as readonly Stage[]).includes(standard.stage)) return standard;
    const mine = proposed.get(standard.stage);
    if (!mine) return { ...standard, enabled: false };
    return {
      stage: standard.stage,
      name: typeof mine.name === "string" ? mine.name : "",
      probability: typeof mine.probability === "number" ? mine.probability / 100 : Number.NaN,
      enabled: true,
    };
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
    const kwacha = typeof row.pricePerYear === "number" ? row.pricePerYear : Number.NaN;
    products.push({
      code,
      name: row.name,
      category: row.category,
      listPrice: Math.round(kwacha * 100),
    });
    if (products.length === MAX_SETUP_PRODUCTS) break;
  }

  const parsed = setupSchema.safeParse({ stages, products });
  if (!parsed.success) {
    return { ok: false, reason: parsed.error.issues[0]?.message ?? "invalid setup" };
  }
  return { ok: true, text: JSON.stringify(parsed.data) };
}
