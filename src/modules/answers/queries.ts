// answers module - reads (E16-02). Every read goes through tenantDb for one organisation
// (ADR-005): a question is matched only against that organisation's own knowledge base.

import "server-only";

import type { NarrativeDeps } from "@/lib/narrative-client";

import type { SessionUser } from "@/lib/auth";
import { generateNarrativeResult } from "@/lib/llm";
import { getOrganisationLocale } from "@/lib/organisation";
import { assertCan } from "@/lib/rbac";
import { tenantDb, type TenantClient } from "@/lib/tenant-db";
import { specsOf } from "@/modules/knowledge/service";
import { KNOWLEDGE_EDITORS } from "@/modules/knowledge/types";
import { loadPricedProducts } from "@/modules/pricing/queries";

import { recordGap } from "./mutations";
import {
  acceptGrounded,
  buildAnswerPrompt,
  buildPassages,
  fallbackAnswer,
  routesToKnowledge,
  noAnswerText,
  readQuestion,
  retrieve,
  sourcesOf,
  type Asked,
  type KnowledgeBase,
  type Passage,
} from "./service";
import {
  GAP_EDITORS,
  type AskChannel,
  type GapRow,
  type GapsView,
  type ProductAnswer,
} from "./types";

/** Everything the organisation wrote down about what it sells. */
export async function loadKnowledgeBase(db: TenantClient): Promise<KnowledgeBase> {
  const [products, priced, cards, objections] = await Promise.all([
    db.product.findMany({
      select: {
        code: true,
        name: true,
        category: true,
        summary: true,
        audience: true,
        benefits: true,
        specs: true,
        sla: true,
        prerequisites: true,
        availability: true,
        faqs: { orderBy: { position: "asc" }, select: { question: true, answer: true } },
      },
      orderBy: { name: "asc" },
    }),
    loadPricedProducts(db),
    db.competitor.findMany({
      where: { active: true },
      select: {
        id: true,
        name: true,
        strengths: true,
        weaknesses: true,
        positioning: true,
        questions: true,
      },
      orderBy: { name: "asc" },
    }),
    db.objection.findMany({
      select: { id: true, text: true, answer: true, productCode: true },
      orderBy: { text: "asc" },
    }),
  ]);
  return {
    sheets: products.map((p) => ({
      code: p.code,
      name: p.name,
      category: p.category,
      summary: p.summary ?? "",
      audience: p.audience ?? "",
      benefits: p.benefits,
      specs: specsOf(p.specs),
      sla: p.sla ?? "",
      prerequisites: p.prerequisites ?? "",
      availability: p.availability ?? "",
      faqs: p.faqs,
    })),
    priced,
    cards: cards.map((c) => ({
      id: c.id,
      name: c.name,
      strengths: c.strengths ?? "",
      weaknesses: c.weaknesses ?? "",
      positioning: c.positioning ?? "",
      questions: c.questions ?? "",
    })),
    objections,
  };
}

export type Grounding = {
  kb: KnowledgeBase;
  asked: Asked;
  passages: Passage[];
  currency: string;
  organisationName: string;
};

/** The passages that answer a question for one organisation, with what the guard needs. */
export async function groundQuestion(organisationId: string, question: string): Promise<Grounding> {
  const db = tenantDb(organisationId);
  const [kb, locale, org] = await Promise.all([
    loadKnowledgeBase(db),
    getOrganisationLocale(organisationId),
    db.organisation.findUnique({ where: { id: organisationId }, select: { name: true } }),
  ]);
  const asked = readQuestion(question, kb);
  return {
    kb,
    asked,
    passages: retrieve(buildPassages(kb, locale.currency), asked),
    currency: locale.currency,
    organisationName: org?.name ?? "",
  };
}

/** The names of the people who keep the knowledge base, for "ask ...". */
async function keepersOf(db: TenantClient): Promise<string[]> {
  const members = await db.membership.findMany({
    where: { role: { in: [...KNOWLEDGE_EDITORS] }, active: true },
    select: { user: { select: { name: true } } },
    orderBy: { createdAt: "asc" },
    take: 3,
  });
  return members.map((m) => m.user.name).filter(Boolean);
}

export type AskContext = {
  organisationId: string;
  askedById: string | null;
  channel: AskChannel;
  leadId?: string | null;
};

/**
 * Answers a product question from the organisation's knowledge base. Brutus words the reply and
 * `acceptGrounded` checks it; with no key, on an error, a timeout or a refused reply the answer
 * is the passages themselves. When nothing is found it says so, names who to ask, and stores
 * the question as a KnowledgeGap. Never throws on a failing model.
 */
export async function answerFromKnowledge(
  ctx: AskContext,
  question: string,
  deps: Partial<NarrativeDeps> = {},
): Promise<ProductAnswer> {
  const db = tenantDb(ctx.organisationId);
  const ground = await groundQuestion(ctx.organisationId, question);
  if (ground.passages.length === 0) {
    await recordGap(ctx, question, ground.asked.products[0] ?? null);
    return { found: false, text: noAnswerText(await keepersOf(db)), sources: [], ai: false };
  }
  const prompt = buildAnswerPrompt(question, ground.passages);
  const result = await generateNarrativeResult(
    ctx.organisationId,
    {
      kind: "PRODUCT_ANSWER",
      refId: ground.passages
        .map((p) => p.id)
        .join("|")
        .slice(0, 190),
      prompt,
      task: { kind: "draft", instructions: prompt },
      fallback: fallbackAnswer(ground.passages),
      accept: (reply) => acceptGrounded(reply, groundedFacts(ground)),
    },
    deps,
  );
  return {
    found: true,
    text: result.text,
    sources: sourcesOf(ground.passages),
    ai: !result.template,
  };
}

/** What `acceptGrounded` checks a reply against, for one grounding. */
export function groundedFacts(ground: Grounding, allowedNames: readonly string[] = []) {
  const catalogue = new Map<string, { code: string; name: string }>();
  for (const p of [...ground.kb.sheets, ...ground.kb.priced]) catalogue.set(p.code, p);
  return {
    passages: ground.passages,
    catalogue: [...catalogue.values()],
    competitors: ground.kb.cards.map((c) => c.name),
    currency: ground.currency,
    allowedNames: [ground.organisationName, "Brutus", ...allowedNames],
  };
}

/**
 * The Brutus chat's product intent: the answer when the question belongs to the knowledge base,
 * else null so the records answer it. `recordsCanAnswer` is whether the question is one the
 * record intents take (a deal, a score, the pipeline).
 */
export async function productAnswerFor(
  user: Pick<SessionUser, "id" | "organisationId">,
  question: string,
  recordsCanAnswer: boolean,
  deps: Partial<NarrativeDeps> = {},
): Promise<ProductAnswer | null> {
  const kb = await loadKnowledgeBase(tenantDb(user.organisationId));
  if (!routesToKnowledge(readQuestion(question, kb), recordsCanAnswer)) return null;
  return answerFromKnowledge(
    { organisationId: user.organisationId, askedById: user.id, channel: "chat" },
    question,
    deps,
  );
}

/** The questions the knowledge base could not answer, open ones first. ADMIN and MANAGER. */
export async function listGaps(user: SessionUser): Promise<GapsView> {
  assertCan(user, "records.view");
  const canEdit = GAP_EDITORS.includes(user.role);
  if (!canEdit) return { open: [], closed: [], canEdit };
  const db = tenantDb(user.organisationId);
  const rows = await db.knowledgeGap.findMany({
    orderBy: [{ lastAskedAt: "desc" }],
    take: 200,
  });
  const ids = [
    ...new Set(rows.flatMap((r) => [r.askedById, r.resolvedById]).filter((x): x is string => !!x)),
  ];
  const people = ids.length
    ? await db.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })
    : [];
  const names = new Map(people.map((u) => [u.id, u.name]));
  const view = rows.map((r): GapRow => ({
    id: r.id,
    question: r.question,
    channel: r.channel,
    askedBy: r.askedById ? (names.get(r.askedById) ?? "A former member") : null,
    timesAsked: r.timesAsked,
    lastAskedAt: r.lastAskedAt.toISOString(),
    resolvedAt: r.resolvedAt?.toISOString() ?? null,
    resolvedBy: r.resolvedById ? (names.get(r.resolvedById) ?? "A former member") : null,
  }));
  return {
    open: view.filter((r) => !r.resolvedAt),
    closed: view.filter((r) => r.resolvedAt).slice(0, 20),
    canEdit,
  };
}

/** How many questions wait for an answer, for the Products page. Zero for people who cannot close them. */
export async function countOpenGaps(user: SessionUser): Promise<number> {
  if (!GAP_EDITORS.includes(user.role)) return 0;
  return tenantDb(user.organisationId).knowledgeGap.count({ where: { resolvedAt: null } });
}
