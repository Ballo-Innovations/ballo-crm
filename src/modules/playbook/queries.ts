// playbook module - reads (E15-08). Every read goes through tenantDb for one organisation.

import "server-only";

import type { SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { assertCan, canEditRecord, opportunityReadFilter } from "@/lib/rbac";
import { tenantDb, type TenantClient } from "@/lib/tenant-db";

import { getStageConfig } from "@/modules/pipeline/queries";
import { isOpenStage } from "@/modules/pipeline/service";

import { guideFor, matchObjections, questionsOf, type DealContext } from "./service";
import {
  PLAYBOOK_EDITORS,
  type DealDiscovery,
  type DiscoveryItem,
  type ObjectionView,
  type PlaybookView,
} from "./types";

async function productNames(db: TenantClient): Promise<Map<string, string>> {
  const rows = await db.product.findMany({ select: { code: true, name: true } });
  return new Map(rows.map((p) => [p.code, p.name]));
}

const OBJECTION_SELECT = {
  id: true,
  text: true,
  answer: true,
  productCode: true,
  sector: true,
  updatedAt: true,
} as const;

async function loadObjections(db: TenantClient, names: Map<string, string>) {
  const rows = await db.objection.findMany({ select: OBJECTION_SELECT, orderBy: { text: "asc" } });
  return rows.map((o): ObjectionView => ({
    ...o,
    productName: o.productCode ? (names.get(o.productCode) ?? o.productCode) : null,
    updatedAt: o.updatedAt.toISOString(),
  }));
}

/** The Playbook page: every objection and guide. Everyone reads; admins and managers edit. */
export async function getPlaybook(user: SessionUser): Promise<PlaybookView> {
  assertCan(user, "records.view");
  const db = tenantDb(user.organisationId);
  const names = await productNames(db);
  const [objections, guides] = await Promise.all([
    loadObjections(db, names),
    db.discoveryGuide.findMany({
      select: { id: true, productCode: true, stageKey: true, questions: true, updatedAt: true },
    }),
  ]);
  // Guides sort by the stage's place in the organisation's pipeline (E12-17).
  const order = (await getStageConfig(db)).map((s) => s.stage);
  return {
    objections,
    guides: guides
      .map((g) => ({
        id: g.id,
        productCode: g.productCode,
        productName: names.get(g.productCode) ?? g.productCode,
        stageKey: g.stageKey,
        questions: questionsOf(g.questions),
        updatedAt: g.updatedAt.toISOString(),
      }))
      .sort(
        (a, b) =>
          a.productName.localeCompare(b.productName) ||
          order.indexOf(a.stageKey) - order.indexOf(b.stageKey),
      ),
    products: [...names]
      .map(([code, name]) => ({ code, name }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    canEdit: PLAYBOOK_EDITORS.includes(user.role),
  };
}

async function visibleDeal(db: TenantClient, user: SessionUser, id: string) {
  const deal = await db.opportunity.findFirst({
    where: { AND: [{ id: String(id) }, opportunityReadFilter(user)] },
    select: {
      id: true,
      ownerId: true,
      stage: true,
      productCodes: true,
      accountId: true,
      account: { select: { sector: true } },
    },
  });
  if (!deal) throw new AppError("NOT_FOUND", "That deal isn't available.");
  return deal;
}

export { visibleDeal as visiblePlaybookDeal };

/** The deal drawer's Discovery section: the guide for the deal's products at its stage. */
export async function getDealDiscovery(
  user: SessionUser,
  opportunityId: string,
): Promise<DealDiscovery> {
  assertCan(user, "records.view");
  const db = tenantDb(user.organisationId);
  const deal = await visibleDeal(db, user, opportunityId);
  const closed = !isOpenStage(deal.stage);
  const [guides, answers, names] = await Promise.all([
    closed || !deal.productCodes.length
      ? Promise.resolve([])
      : db.discoveryGuide.findMany({
          where: { productCode: { in: deal.productCodes }, stageKey: deal.stage },
          select: { id: true, productCode: true, stageKey: true, questions: true },
        }),
    db.discoveryAnswer.findMany({
      where: { opportunityId: deal.id },
      select: { question: true, answer: true, guideId: true, answeredById: true, answeredAt: true },
      orderBy: { answeredAt: "asc" },
    }),
    productNames(db),
  ]);
  const people = [...new Set(answers.flatMap((a) => (a.answeredById ? [a.answeredById] : [])))];
  const who = people.length
    ? new Map(
        (
          await db.user.findMany({
            where: { id: { in: people } },
            select: { id: true, name: true },
          })
        ).map((u) => [u.id, u.name ?? "A member"]),
      )
    : new Map<string, string>();
  const byQuestion = new Map(answers.map((a) => [a.question, a]));
  const item = (
    question: string,
    guideId: string | null,
    productCode: string | null,
  ): DiscoveryItem => {
    const a = byQuestion.get(question);
    return {
      question,
      guideId,
      productName: productCode ? (names.get(productCode) ?? productCode) : null,
      answered: !!a,
      answer: a?.answer ?? "",
      answeredBy: a?.answeredById ? (who.get(a.answeredById) ?? "A former member") : null,
      answeredAt: a ? a.answeredAt.toISOString() : null,
    };
  };
  const asked = guideFor(guides, deal.productCodes, deal.stage);
  const inGuide = new Set(asked.map((q) => q.question));
  const items = [
    ...asked.map((q) => item(q.question, q.guideId, q.productCode)),
    // Answers from an earlier stage or a changed guide stay on the deal.
    ...answers
      .filter((a) => !inGuide.has(a.question))
      .map((a) => item(a.question, a.guideId, null)),
  ];
  return {
    stage: deal.stage,
    items,
    noGuide: !closed && deal.productCodes.length > 0 && asked.length === 0,
    closed,
    hasProducts: deal.productCodes.length > 0,
    canEdit: canEditRecord(user, deal),
  };
}

/**
 * Objections for a search, from the deal drawer, a composer or the palette. With a deal, only
 * those that fit its products and sector, most specific first.
 */
export async function searchObjections(
  user: SessionUser,
  raw: { query?: string; opportunityId?: string | null },
  limit = 8,
): Promise<ObjectionView[]> {
  assertCan(user, "records.view");
  const db = tenantDb(user.organisationId);
  let ctx: DealContext | undefined;
  if (raw.opportunityId) {
    const deal = await visibleDeal(db, user, raw.opportunityId);
    ctx = { productCodes: deal.productCodes, sector: deal.account.sector };
  }
  const all = await loadObjections(db, await productNames(db));
  return matchObjections(all, String(raw.query ?? "").slice(0, 200), ctx).slice(0, limit);
}
