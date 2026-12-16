// saleskit module - reads (page review, 16 Dec 2026). Every read goes through tenantDb for one
// organisation; the kit's own rules stay in the competitors, playbook and materials modules,
// which these reads reuse.

import "server-only";

import type { SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { assertCan, canEditRecord, opportunityReadFilter } from "@/lib/rbac";
import { tenantDb, type TenantClient } from "@/lib/tenant-db";
import { GAP_EDITORS } from "@/modules/answers/types";
import {
  getCompetitor,
  getDealCompetitors,
  listCompetitors,
} from "@/modules/competitors/queries";
import { headToHead, winRateRange } from "@/modules/competitors/service";
import { COMPETITOR_EDITORS } from "@/modules/competitors/types";
import { featureEnabled } from "@/modules/industry/queries";
import { getDealMaterials, listMaterials } from "@/modules/materials/queries";
import { MATERIAL_EDITORS } from "@/modules/materials/types";
import { isOpenStage } from "@/modules/pipeline/service";
import { LOST_STAGE, OPEN_STAGE_FILTER, WON_STAGE } from "@/modules/pipeline/types";
import { getDealDiscovery, getPlaybook, searchObjections } from "@/modules/playbook/queries";
import { PLAYBOOK_EDITORS } from "@/modules/playbook/types";

import { kitMaterials, kitRecord, openDealCounts } from "./service";
import type {
  BattlecardDetail,
  DealKit,
  KitBattlecard,
  KitGap,
  KitLibrary,
  KitRecord,
} from "./types";

const NO_RECORD: KitRecord = { met: 0, won: 0, bySector: [], topLossReason: null };

/** The most fitting answers a deal's Sales kit tab lists (it shows three until asked for all). */
const DEAL_ANSWERS = 200;

/**
 * Our record against each competitor: the closed deals the user can see that named it, with an
 * expected close date in the last 12 months (the range Insights' win rates use by default).
 */
async function records(
  db: TenantClient,
  user: SessionUser,
  ids: readonly string[],
  now: Date,
): Promise<Map<string, KitRecord>> {
  if (!ids.length) return new Map();
  const range = winRateRange({}, now);
  const rows = await db.opportunity.findMany({
    where: {
      AND: [
        opportunityReadFilter(user),
        { stage: { in: [WON_STAGE, LOST_STAGE] } },
        { closeDate: { gte: range.from, lte: range.to } },
        { competitors: { some: { competitorId: { in: [...ids] } } } },
      ],
    },
    select: {
      stage: true,
      lostReason: true,
      account: { select: { sector: true } },
      competitors: { select: { competitorId: true } },
    },
  });
  const deals = rows.map((d) => ({
    won: d.stage === WON_STAGE,
    competitorIds: d.competitors.map((c) => c.competitorId),
    sector: d.account.sector,
    lostReason: d.lostReason,
  }));
  return new Map(ids.map((id) => [id, kitRecord(headToHead(id, deals))]));
}

/**
 * A deal's Sales kit tab: the battlecard of each competitor named on it (none while competitors
 * are switched off), the discovery questions for its products at its stage, the objection
 * answers that fit its products and sector, and the materials that fit it, closest first, with
 * its account's contacts to send them to. Anyone who can see the deal reads it.
 */
export async function getDealKit(
  user: SessionUser,
  opportunityId: string,
  now = new Date(),
): Promise<DealKit> {
  assertCan(user, "records.view");
  const db = tenantDb(user.organisationId);
  const deal = await db.opportunity.findFirst({
    where: { AND: [{ id: String(opportunityId) }, opportunityReadFilter(user)] },
    select: {
      id: true,
      name: true,
      ownerId: true,
      stage: true,
      productCodes: true,
      account: { select: { name: true, sector: true } },
      committee: { select: { contactId: true, role: true } },
    },
  });
  if (!deal) throw new AppError("NOT_FOUND", "That record isn't available.");
  const [competitorsOn, committeeOn] = await Promise.all([
    featureEnabled(user.organisationId, "competitors"),
    featureEnabled(user.organisationId, "buyingCommittee"),
  ]);
  const [discovery, answers, materials, competitors, products] = await Promise.all([
    getDealDiscovery(user, deal.id),
    searchObjections(user, { query: "", opportunityId: deal.id }, DEAL_ANSWERS),
    getDealMaterials(user, deal.id),
    competitorsOn ? getDealCompetitors(user, deal.id) : Promise.resolve(null),
    db.product.findMany({
      where: { code: { in: deal.productCodes } },
      select: { code: true, name: true },
    }),
  ]);
  const recs = competitors
    ? await records(
        db,
        user,
        competitors.named.map((c) => c.id),
        now,
      )
    : new Map<string, KitRecord>();
  // Committee roles only count while the organisation uses the buying committee.
  const committee = committeeOn ? deal.committee : [];
  const roleOf = new Map(committee.map((m) => [m.contactId, m.role]));
  const productName = new Map(products.map((p) => [p.code, p.name]));
  return {
    deal: {
      id: deal.id,
      name: deal.name,
      accountName: deal.account.name,
      stage: deal.stage,
      closed: !isOpenStage(deal.stage),
      sector: deal.account.sector,
      products: deal.productCodes.map((code) => ({ code, name: productName.get(code) ?? code })),
    },
    competitors: competitors && {
      named: competitors.named.map((c) => ({ ...c, record: recs.get(c.id) ?? NO_RECORD })),
      options: competitors.options,
    },
    discovery,
    answers,
    materials: kitMaterials(materials.items, {
      sector: deal.account.sector,
      productCodes: deal.productCodes,
      roles: [...new Set(committee.map((m) => m.role))],
    }),
    contacts: materials.contacts
      .map((c) => ({ ...c, role: roleOf.get(c.id) ?? null }))
      .sort((a, b) => Number(!!b.role) - Number(!!a.role)),
    can: {
      editDeal: canEditRecord(user, deal),
      editBattlecards: competitorsOn && COMPETITOR_EDITORS.includes(user.role),
      editPlaybook: PLAYBOOK_EDITORS.includes(user.role),
      editMaterials: MATERIAL_EDITORS.includes(user.role),
    },
  };
}

/**
 * The Kit library: every battlecard (while competitors are on) with our record against it, the
 * objection answers and discovery guides, the materials, the open deals the coverage grid
 * counts, and the questions nobody could answer (for the people who close them). Everyone who
 * can see records reads it; who may change each part is in `can`.
 */
export async function getKitLibrary(user: SessionUser, now = new Date()): Promise<KitLibrary> {
  assertCan(user, "records.view");
  const db = tenantDb(user.organisationId);
  const competitorsOn = await featureEnabled(user.organisationId, "competitors");
  const seesGaps = GAP_EDITORS.includes(user.role);
  const [cards, playbook, materials, open, gapRows] = await Promise.all([
    competitorsOn ? listCompetitors(user) : Promise.resolve([]),
    getPlaybook(user),
    listMaterials(user),
    db.opportunity.findMany({
      where: { AND: [opportunityReadFilter(user), { stage: OPEN_STAGE_FILTER }] },
      select: { productCodes: true, account: { select: { sector: true } } },
    }),
    seesGaps
      ? db.knowledgeGap.findMany({
          where: { resolvedAt: null },
          orderBy: [{ timesAsked: "desc" }, { lastAskedAt: "desc" }],
          take: 50,
          select: {
            id: true,
            question: true,
            channel: true,
            askedById: true,
            timesAsked: true,
            lastAskedAt: true,
            productCode: true,
          },
        })
      : Promise.resolve([]),
  ]);
  const [recs, askers] = await Promise.all([
    records(
      db,
      user,
      cards.map((c) => c.id),
      now,
    ),
    askerNames(
      db,
      gapRows.flatMap((g) => (g.askedById ? [g.askedById] : [])),
    ),
  ]);
  const gaps = gapRows.map(
    (g): KitGap => ({
      id: g.id,
      question: g.question,
      channel: g.channel,
      askedBy: g.askedById ? (askers.get(g.askedById) ?? "A former member") : null,
      timesAsked: g.timesAsked,
      lastAskedAt: g.lastAskedAt.toISOString(),
      productCode: g.productCode,
    }),
  );
  return {
    competitorsOn,
    battlecards: cards.map((c): KitBattlecard => ({ ...c, record: recs.get(c.id) ?? NO_RECORD })),
    objections: playbook.objections,
    guides: playbook.guides,
    materials: materials.items,
    products: playbook.products,
    openDeals: openDealCounts(
      open.map((d) => ({ productCodes: d.productCodes, sector: d.account.sector })),
    ),
    gaps,
    can: {
      editBattlecards: competitorsOn && COMPETITOR_EDITORS.includes(user.role),
      editPlaybook: PLAYBOOK_EDITORS.includes(user.role),
      editMaterials: MATERIAL_EDITORS.includes(user.role),
      answerGaps: seesGaps && PLAYBOOK_EDITORS.includes(user.role),
    },
  };
}

async function askerNames(db: TenantClient, ids: string[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids)];
  if (!unique.length) return new Map();
  const people = await db.user.findMany({
    where: { id: { in: unique } },
    select: { id: true, name: true },
  });
  return new Map(people.map((u) => [u.id, u.name ?? "A member"]));
}

/**
 * One battlecard in full: the card, our record against the competitor, and the open deals the
 * user can see that name it (largest first). Not available while competitors are switched off.
 */
export async function getBattlecard(
  user: SessionUser,
  id: string,
  now = new Date(),
): Promise<BattlecardDetail> {
  assertCan(user, "records.view");
  if (!(await featureEnabled(user.organisationId, "competitors"))) {
    throw new AppError("NOT_FOUND", "That competitor isn't available.");
  }
  const db = tenantDb(user.organisationId);
  const base = await getCompetitor(user, id);
  const [recs, deals] = await Promise.all([
    records(db, user, [base.id], now),
    db.opportunity.findMany({
      where: {
        AND: [
          opportunityReadFilter(user),
          { stage: OPEN_STAGE_FILTER },
          { competitors: { some: { competitorId: base.id } } },
        ],
      },
      select: {
        id: true,
        name: true,
        stage: true,
        amount: true,
        grade: true,
        score: true,
        account: { select: { name: true } },
        owner: { select: { name: true } },
      },
      orderBy: [{ amount: "desc" }, { name: "asc" }],
      take: 50,
    }),
  ]);
  return {
    card: { ...base, record: recs.get(base.id) ?? NO_RECORD },
    openDeals: deals.map((d) => ({
      id: d.id,
      name: d.name,
      accountName: d.account.name,
      stage: d.stage,
      owner: d.owner.name ?? "A member",
      amount: d.amount,
      grade: d.grade,
      score: d.score,
    })),
  };
}
