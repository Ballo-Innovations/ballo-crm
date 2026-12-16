// pipeline module - Leads, opportunities, stages, Kanban.
// Owner: Dev A | Epic: E1 (docs/04-delivery/03-tickets.csv)
//
// Read queries (Prisma). Apply row-level filters here: reps see own + team records.

import "server-only";

import type { Prisma } from "@prisma/client";

import { dayStartIn, toISODate } from "@/lib/dates";
import { getOrganisationLocale, organisationPlan } from "@/lib/organisation";
import { pipelineLimit } from "@/lib/plans";
import { tenantDb, type TenantClient } from "@/lib/tenant-db";
import {
  accountReadFilter,
  assertCan,
  scopeFor,
  type RbacUser,
  opportunityReadFilter,
  narrowed,
  reportingLine,
} from "@/lib/rbac";

import { eventPoints } from "@/modules/accounts/service";
import { NEXT_STEP_SELECT, toNextStep } from "@/modules/tasks/service";

import { customFilterIds, customTextIds, loadDefs } from "@/modules/customfields/queries";
import { readTriage } from "@/modules/leadgen/service";

import { leadOrder, statusFilter } from "./nurture";
import {
  buildStageConfig,
  isOpenStage,
  isStandardStageList,
  leadTabCounts,
  median,
  openStages,
  pageAcrossGroups,
  pickPipeline,
  replyFirstOrder,
  replyMinutes,
  stageLabels,
  stagesOfPipeline,
  untimedLateBefore,
} from "./service";
import {
  DEFAULT_PIPELINES,
  MAIN_PIPELINE,
  OPEN_STAGE_FILTER,
  type PipelineDef,
  type StageConfig,
  type StageKey,
  type StageSettingsView,
  type OpportunityDetail,
  type BoardParams,
  type BoardResult,
  CLOSED_LEAD_STATUSES,
  LEAD_BOARD_STATUSES,
  type LeadBoardColumn,
  type LeadBoardResult,
  type LeadListParams,
  type LeadListResult,
  type LeadListSummary,
  type LeadRow,
} from "./types";

/**
 * Which leads a user may see (security doc: "View all accounts/opps", team only for reps).
 * Leads have a plain ownerId, so a rep's team is resolved to its member ids; reps also see the
 * unassigned pool so new leads can be picked up.
 */
export async function leadReadFilter(user: RbacUser): Promise<Prisma.LeadWhereInput> {
  // A team filter (E18-02) narrows to the team's leads; the unassigned pool drops out of it.
  return narrowed(user, await leadScope(user));
}

async function leadScope(user: RbacUser): Promise<Prisma.LeadWhereInput> {
  const db = tenantDb(user.organisationId);
  const scope = scopeFor(user.role, "records.view");
  if (scope === "all") {
    // A manager bounded by their reporting line (E18-02) still sees the unassigned pool.
    const line = reportingLine(user);
    return line ? { OR: [{ ownerId: { in: [...line] } }, { ownerId: null }] } : {};
  }
  if (scope === "none") return { id: { in: [] } };
  const members =
    scope === "team" && user.teamId
      ? (
          await db.membership.findMany({
            where: { teamId: user.teamId, active: true },
            select: { userId: true },
          })
        ).map((m) => m.userId)
      : [user.id];
  return { OR: [{ ownerId: { in: members } }, { ownerId: null }] };
}

const LEAD_FIELDS = {
  id: true,
  company: true,
  contactName: true,
  email: true,
  phone: true,
  sector: true,
  source: true,
  channel: true,
  status: true,
  notes: true,
  ownerId: true,
  createdAt: true,
  convertedOpportunityId: true,
  kind: true,
  accountId: true,
  contractId: true,
  account: { select: { name: true } },
  contract: { select: { title: true, annualValue: true } },
  revisitAt: true,
  nurtureReason: true,
  customFields: true,
  tasks: NEXT_STEP_SELECT,
  // Leads page review: fit, the first-reply clock and the reason it was disqualified.
  fitScore: true,
  grade: true,
  slaDueAt: true,
  firstTouchAt: true,
  rejectedReason: true,
} as const;

/** The row as the screens read it: the open-task relation becomes the next step. */
function withNextStep<T extends { tasks: { title: string; dueAt: Date }[] }>(row: T) {
  const { tasks, ...rest } = row;
  return { ...rest, nextStep: toNextStep(tasks) };
}

async function withOwners<T extends { ownerId: string | null }>(db: TenantClient, rows: T[]) {
  const ids = [...new Set(rows.map((r) => r.ownerId).filter((id): id is string => !!id))];
  const names = new Map(
    (await db.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).map(
      (u) => [u.id, u.name],
    ),
  );
  return rows.map((r) => ({ ...r, owner: r.ownerId ? (names.get(r.ownerId) ?? null) : null }));
}

/** Leads a person works: not waiting for review (SUGGESTED) and not turned down (REJECTED). */
export const REVIEWED_ONLY: Prisma.LeadWhereInput = {
  status: { notIn: ["SUGGESTED", "REJECTED"] },
};

/**
 * Every word must appear in the company, the contact name, the email or (E18-03) a text custom
 * field; `customIds[i]` are the leads whose custom text holds word i.
 */
function searchFilter(q: string, customIds: string[][] = []): Prisma.LeadWhereInput[] {
  return q
    .split(/\s+/)
    .filter(Boolean)
    .map((word, i) => {
      const contains = { contains: word, mode: "insensitive" as const };
      return {
        OR: [
          { company: contains },
          { contactName: contains },
          { email: contains },
          ...(customIds[i]?.length ? [{ id: { in: customIds[i] } }] : []),
        ],
      };
    });
}

/** Leads owed a first reply: new, and nobody has reached them yet. */
const OWED: Prisma.LeadWhereInput = { status: "NEW", firstTouchAt: null };
const NOT_OWED: Prisma.LeadWhereInput = {
  OR: [{ status: { not: "NEW" } }, { firstTouchAt: { not: null } }],
};
const CLOSED: Prisma.LeadWhereInput = { status: { in: [...CLOSED_LEAD_STATUSES] } };

/** Owed leads past their reply-by time: their own, or the standard time after they came in. */
function lateWhere(now: Date): Prisma.LeadWhereInput {
  return {
    AND: [
      OWED,
      {
        OR: [
          { slaDueAt: { lte: now } },
          { slaDueAt: null, createdAt: { lte: untimedLateBefore(now) } },
        ],
      },
    ],
  };
}
const NOT_CLOSED: Prisma.LeadWhereInput = { status: { notIn: [...CLOSED_LEAD_STATUSES] } };

/** `owner=me` is the user's own leads, `owner=none` the unassigned pool. */
function ownerFilter(user: RbacUser, owner: LeadListParams["owner"]): Prisma.LeadWhereInput[] {
  if (owner === "me") return [{ ownerId: user.id }];
  if (owner === "none") return [{ ownerId: null }];
  return [];
}

/**
 * The leads list's filters as where-clauses: search, sector, channel, owner and custom fields.
 * The status filter is separate, since the tabs count each status under the same filters.
 */
async function leadFilters(
  user: RbacUser,
  p: LeadListParams,
  opts: { owner?: boolean } = {},
): Promise<Prisma.LeadWhereInput[]> {
  const db = tenantDb(user.organisationId);
  // E18-03: custom field filters and text, read from the JSON column by id.
  const defs = await loadDefs(db, "LEAD", { activeOnly: true });
  const [cfIds, textIds] = await Promise.all([
    p.cf ? customFilterIds(user.organisationId, "LEAD", defs, p.cf) : null,
    Promise.all(
      p.q
        .split(/\s+/)
        .filter(Boolean)
        .map((w) => customTextIds(user.organisationId, "LEAD", defs, w)),
    ),
  ]);
  return [
    ...(cfIds ? [{ id: { in: cfIds } }] : []),
    ...(p.sector.length ? [{ sector: { in: p.sector } }] : []),
    ...(p.channel?.length ? [{ channel: { in: p.channel } }] : []),
    ...(opts.owner === false ? [] : ownerFilter(user, p.owner)),
    ...searchFilter(p.q, textIds),
  ];
}

/** The status part of the list's filter: the statuses asked for, else every worked one but nurture. */
function statusWhere(status: LeadListParams["status"]): Prisma.LeadWhereInput[] {
  // Suggested and rejected leads wait in the review queue (E13-03, E13-08): they are shown
  // only when asked for by status, never in the default view or its counts.
  return [statusFilter(status), ...(status.length ? [] : [REVIEWED_ONLY])];
}

/** The leads list (E1-01): newest first unless a sort is picked, paged, scoped to the user. */
export async function listLeads(user: RbacUser, p: LeadListParams): Promise<LeadListResult> {
  const db = tenantDb(user.organisationId);
  const scope = await leadReadFilter(user);
  const where: Prisma.LeadWhereInput = {
    AND: [scope, ...statusWhere(p.status), ...(await leadFilters(user, p))],
  };
  const [total, grandTotal, nurturing] = await Promise.all([
    db.lead.count({ where }),
    db.lead.count({ where: { AND: [scope, REVIEWED_ONLY] } }),
    db.lead.count({ where: { AND: [scope, { status: "NURTURE" }] } }),
  ]);
  const pageCount = Math.max(1, Math.ceil(total / p.pageSize));
  const page = Math.min(p.page, pageCount);
  const skip = (page - 1) * p.pageSize;
  const rows =
    p.sort === "reply"
      ? await replyFirstPage(db, where, skip, p.pageSize)
      : await db.lead.findMany({
          where,
          orderBy: leadOrder(p),
          skip,
          take: p.pageSize,
          select: LEAD_FIELDS,
        });
  return {
    rows: await withOwners(db, rows.map(withNextStep)),
    nurturing,
    total,
    grandTotal,
    page,
    pageCount,
  };
}

const NEWEST: Prisma.LeadOrderByWithRelationInput[] = [{ createdAt: "desc" }, { id: "desc" }];

/**
 * A page in reply-first order (leads page review): leads owed a first reply by their reply-by
 * time, earliest first; then the open rest, newest first; then the closed ones, newest first.
 * The reply-by time is the lead's own or one taken from when it came in, so the owed group is
 * read in two parts, each already in order, and only as far as this page needs.
 */
async function replyFirstPage(
  db: TenantClient,
  where: Prisma.LeadWhereInput,
  skip: number,
  take: number,
) {
  const owedWhere = { AND: [where, OWED] };
  const openWhere = { AND: [where, NOT_OWED, NOT_CLOSED] };
  const closedWhere = { AND: [where, CLOSED] };
  const need = skip + take;
  const clock = { id: true, createdAt: true, slaDueAt: true } as const;
  const [owedCount, openCount, closedCount, timed, untimed] = await Promise.all([
    db.lead.count({ where: owedWhere }),
    db.lead.count({ where: openWhere }),
    db.lead.count({ where: closedWhere }),
    db.lead.findMany({
      where: { AND: [owedWhere, { slaDueAt: { not: null } }] },
      orderBy: [{ slaDueAt: "asc" }, ...NEWEST],
      take: need,
      select: clock,
    }),
    db.lead.findMany({
      where: { AND: [owedWhere, { slaDueAt: null }] },
      orderBy: [{ createdAt: "asc" }, { id: "desc" }],
      take: need,
      select: clock,
    }),
  ]);
  const [owed, open, closed] = pageAcrossGroups([owedCount, openCount, closedCount], skip, take);
  const owedIds = replyFirstOrder([...timed, ...untimed])
    .slice(owed!.skip, owed!.skip + owed!.take)
    .map((l) => l.id);
  const [owedRows, openRows, closedRows] = await Promise.all([
    owedIds.length
      ? db.lead.findMany({ where: { id: { in: owedIds } }, select: LEAD_FIELDS })
      : [],
    open!.take
      ? db.lead.findMany({
          where: openWhere,
          orderBy: NEWEST,
          skip: open!.skip,
          take: open!.take,
          select: LEAD_FIELDS,
        })
      : [],
    closed!.take
      ? db.lead.findMany({
          where: closedWhere,
          orderBy: NEWEST,
          skip: closed!.skip,
          take: closed!.take,
          select: LEAD_FIELDS,
        })
      : [],
  ]);
  const byId = new Map(owedRows.map((r) => [r.id, r]));
  return [
    ...owedIds.map((id) => byId.get(id)).filter((r): r is (typeof owedRows)[number] => !!r),
    ...openRows,
    ...closedRows,
  ];
}

/**
 * The counts around the leads list (leads page review): each status tab under the other filters,
 * the unassigned leads in the tab, and the reply strip, which reads every lead the user can see
 * (the team picker applies; search and filters do not).
 */
export async function getLeadListSummary(
  user: RbacUser,
  p: LeadListParams,
  now: Date = new Date(),
): Promise<LeadListSummary> {
  const db = tenantDb(user.organisationId);
  const scope = await leadReadFilter(user);
  const [filters, others] = await Promise.all([
    leadFilters(user, p),
    leadFilters(user, p, { owner: false }),
  ]);
  const [byStatus, unassigned, reply] = await Promise.all([
    db.lead.groupBy({
      by: ["status"],
      where: { AND: [scope, REVIEWED_ONLY, ...filters] },
      _count: { _all: true },
    }),
    db.lead.count({
      where: {
        AND: [scope, ...statusWhere(p.status), ...others, { ownerId: null }],
      },
    }),
    replyFacts(user, scope, now),
  ]);
  return {
    tabs: leadTabCounts(Object.fromEntries(byStatus.map((g) => [g.status, g._count._all]))),
    unassigned,
    reply,
  };
}

/** Who is owed a first reply, how many are late, which to open first, and the month's median. */
async function replyFacts(user: RbacUser, scope: Prisma.LeadWhereInput, now: Date) {
  const db = tenantDb(user.organisationId);
  const owed = { AND: [scope, OWED] };
  const { timeZone } = await getOrganisationLocale(user.organisationId);
  const monthStart = dayStartIn(`${toISODate(now, { timeZone }).slice(0, 8)}01`, timeZone);
  const [waiting, late, timed, untimed, replied] = await Promise.all([
    db.lead.count({ where: owed }),
    db.lead.count({ where: { AND: [scope, lateWhere(now)] } }),
    db.lead.findFirst({
      where: { AND: [owed, { slaDueAt: { not: null } }] },
      orderBy: [{ slaDueAt: "asc" }, ...NEWEST],
      select: { id: true, createdAt: true, slaDueAt: true },
    }),
    db.lead.findFirst({
      where: { AND: [owed, { slaDueAt: null }] },
      orderBy: [{ createdAt: "asc" }, { id: "desc" }],
      select: { id: true, createdAt: true, slaDueAt: true },
    }),
    db.lead.findMany({
      where: { AND: [scope, { firstTouchAt: { gte: monthStart, lte: now } }] },
      select: { createdAt: true, firstTouchAt: true },
      take: 5000,
    }),
  ]);
  const first = [timed, untimed].filter((l): l is NonNullable<typeof l> => l !== null);
  const next = replyFirstOrder(first)[0] ?? null;
  return {
    waiting,
    late,
    nextId: next?.id ?? null,
    medianMinutes: median(
      replied.map((r) => replyMinutes(r.createdAt, r.firstTouchAt ?? r.createdAt)),
    ),
  };
}

/** How many cards each board column shows; the rest are a search away. */
export const BOARD_COLUMN_LIMIT = 50;
const CLOSED_LIMIT = 30;

/**
 * The status board (leads page review): New, Contacted, Qualified and Nurture under the list's
 * filters, each with its count. New is in reply-first order with its overdue count; Contacted and
 * Qualified best fit first; Nurture soonest revisit first. Converted and disqualified leads come
 * separately for the Closed button, most recently changed first.
 */
export async function listLeadBoard(
  user: RbacUser,
  p: LeadListParams,
  opts: { reviews?: boolean } = {},
  now: Date = new Date(),
): Promise<LeadBoardResult> {
  const db = tenantDb(user.organisationId);
  const scope = await leadReadFilter(user);
  const filters = await leadFilters(user, p);
  const base = (status: Prisma.LeadWhereInput): Prisma.LeadWhereInput => ({
    AND: [scope, status, ...filters],
  });
  const columns = await Promise.all(
    LEAD_BOARD_STATUSES.map(async (status): Promise<LeadBoardColumn> => {
      const where = base({ status });
      const [total, rows, overdue, noNextStep] = await Promise.all([
        db.lead.count({ where }),
        status === "NEW"
          ? replyFirstPage(db, where, 0, BOARD_COLUMN_LIMIT)
          : db.lead.findMany({
              where,
              orderBy: leadOrder({ status: [status], sort: status === "NURTURE" ? "revisit" : "fit" }),
              take: BOARD_COLUMN_LIMIT,
              select: LEAD_FIELDS,
            }),
        status === "NEW"
          ? db.lead.count({ where: { AND: [where, lateWhere(now)] } })
          : 0,
        status === "CONTACTED"
          ? db.lead.count({ where: { AND: [where, { tasks: { none: { doneAt: null } } }] } })
          : 0,
      ]);
      return {
        status,
        total,
        rows: await withOwners(db, rows.map(withNextStep)),
        overdue,
        noNextStep,
      };
    }),
  );
  const closedWhere = base(CLOSED);
  const [closedTotal, closedRows, rejected, grandTotal] = await Promise.all([
    db.lead.count({ where: closedWhere }),
    db.lead.findMany({
      where: closedWhere,
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
      take: CLOSED_LIMIT,
      select: LEAD_FIELDS,
    }),
    opts.reviews ? db.lead.count({ where: { AND: [scope, { status: "REJECTED" }] } }) : 0,
    db.lead.count({ where: { AND: [scope, REVIEWED_ONLY] } }),
  ]);
  return {
    columns,
    closed: { total: closedTotal, rows: await withOwners(db, closedRows.map(withNextStep)) },
    rejected,
    grandTotal,
  };
}

/** One lead for the drawer; null when it does not exist or is not visible. */
export async function getLead(user: RbacUser, id: string): Promise<LeadRow | null> {
  const db = tenantDb(user.organisationId);
  const lead = await db.lead.findFirst({
    where: { AND: [await leadReadFilter(user), { id }] },
    select: { ...LEAD_FIELDS, enrichment: true },
  });
  if (!lead) return null;
  // The triage label and the words that decided it, for the drawer (E13-28).
  const { enrichment, ...row } = lead;
  return { ...(await withOwners(db, [withNextStep(row)]))[0]!, triage: readTriage(enrichment) };
}

// ---------- Board (E1-04) ----------

/** Open deals the user can see, searched (name or account) and filtered, for the board. */
export async function listBoard(user: RbacUser, p: BoardParams): Promise<BoardResult> {
  const db = tenantDb(user.organisationId);
  // E22-05: the board shows one pipeline: the open deals in that pipeline's stages. With one
  // pipeline that is every open deal, so the stages are read only when there are more.
  const pipelines = await getPipelines(db);
  let stage: Prisma.OpportunityWhereInput["stage"] = OPEN_STAGE_FILTER;
  if (pipelines.length > 1) {
    const all = await getStageConfig(db, pipelines);
    const columns = openStages(stagesOfPipeline(all, pickPipeline(pipelines, p.pipeline).key));
    stage = { in: columns.map((s) => s.stage) };
  }
  const visible: Prisma.OpportunityWhereInput = { stage, ...opportunityReadFilter(user) };
  const words = p.q.split(/\s+/).filter(Boolean);
  const where: Prisma.OpportunityWhereInput = {
    AND: [
      visible,
      ...words.map((w) => ({
        OR: [
          { name: { contains: w, mode: "insensitive" as const } },
          { account: { name: { contains: w, mode: "insensitive" as const } } },
        ],
      })),
      p.owner.length ? { ownerId: { in: p.owner } } : {},
      p.grade.length ? { grade: { in: p.grade } } : {},
      p.sector.length ? { account: { sector: { in: p.sector } } } : {},
    ],
  };
  const [rows, grandTotal, owners] = await Promise.all([
    db.opportunity.findMany({
      where,
      orderBy: { amount: "desc" },
      take: 500,
      select: {
        id: true,
        name: true,
        stage: true,
        amount: true,
        weightedValue: true,
        grade: true,
        score: true,
        ownerId: true,
        closeDate: true,
        customFields: true,
        account: { select: { name: true } },
        tasks: NEXT_STEP_SELECT,
      },
    }),
    db.opportunity.count({ where: visible }),
    db.user.findMany({
      // Users are platform-wide: name the organisation, or owners of other tenants' deals match.
      where: { ownedOpps: { some: { AND: [visible, { organisationId: user.organisationId }] } } },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
  ]);
  return {
    cards: rows.map(({ account, tasks, ...r }) => ({
      ...r,
      account: account.name,
      nextStep: toNextStep(tasks),
    })),
    grandTotal,
    owners,
  };
}

// ---------- Drawer (E1-05) ----------

/** One deal for the drawer, or null when it does not exist or the user cannot see it. */
export async function getOpportunity(
  user: RbacUser,
  id: string,
): Promise<OpportunityDetail | null> {
  const db = tenantDb(user.organisationId);
  const o = await db.opportunity.findFirst({
    where: { id, ...opportunityReadFilter(user) },
    select: {
      id: true,
      name: true,
      ownerId: true,
      owner: { select: { name: true } },
      account: {
        select: {
          id: true,
          name: true,
          contacts: {
            select: { id: true, firstName: true, lastName: true },
            orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
            take: 200,
          },
        },
      },
      stage: true,
      pipelineKey: true,
      amount: true,
      weightedValue: true,
      closeDate: true,
      productCodes: true,
      competitorPresent: true,
      budgetConfirmed: true,
      grade: true,
      score: true,
      lastActivityAt: true,
      lostReason: true,
      customFields: true,
      committee: {
        select: {
          id: true,
          role: true,
          engaged: true,
          contact: { select: { firstName: true, lastName: true, title: true } },
        },
      },
      events: {
        orderBy: [{ occurredAt: "desc" }, { id: "desc" }],
        take: 50,
        select: {
          id: true,
          type: true,
          title: true,
          body: true,
          occurredAt: true,
          createdById: true,
          contact: { select: { firstName: true, lastName: true } },
        },
      },
    },
  });
  if (!o) return null;
  const authorIds = [
    ...new Set(o.events.map((e) => e.createdById).filter((x): x is string => !!x)),
  ];
  const authors = new Map(
    (
      await db.user.findMany({ where: { id: { in: authorIds } }, select: { id: true, name: true } })
    ).map((u) => [u.id, u.name]),
  );
  const { owner, committee, events, account, ...rest } = o;
  return {
    ...rest,
    account: { id: account.id, name: account.name },
    contacts: account.contacts.map((c) => ({ id: c.id, name: `${c.firstName} ${c.lastName}` })),
    owner: owner.name,
    committee: committee
      .map((m) => ({
        id: m.id,
        name: `${m.contact.firstName} ${m.contact.lastName}`,
        title: m.contact.title,
        role: m.role,
        engaged: m.engaged,
      }))
      .sort((a, b) => a.role.localeCompare(b.role) || a.name.localeCompare(b.name)),
    events: events.map((e) => ({
      id: e.id,
      type: e.type,
      title: e.title,
      body: e.body,
      occurredAt: e.occurredAt,
      points: eventPoints(e.type),
      createdBy: e.createdById ? (authors.get(e.createdById) ?? null) : null,
      contact: e.contact ? `${e.contact.firstName} ${e.contact.lastName}` : null,
    })),
  };
}

/** Accounts a new deal can belong to: the ones the user can see, by name. */
/**
 * Who a manager or admin may give a lead to: active users who sell (reps, managers, admins).
 * Empty for anyone who cannot assign, so the form shows no Owner field to them.
 */
export async function listLeadOwnerOptions(
  user: RbacUser,
): Promise<{ id: string; name: string }[]> {
  const db = tenantDb(user.organisationId);
  if (scopeFor(user.role, "records.edit") !== "all") return [];
  // A manager bounded by their reporting line hands records only to people in it (E18-02).
  const line = reportingLine(user);
  return db.user.findMany({
    where: {
      ...(line ? { id: { in: [...line] } } : {}),
      memberships: {
        some: {
          organisationId: user.organisationId,
          active: true,
          role: { in: ["REP", "MANAGER", "ADMIN"] },
        },
      },
    },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });
}

export async function listAccountOptions(user: RbacUser): Promise<{ id: string; name: string }[]> {
  const db = tenantDb(user.organisationId);
  return db.account.findMany({
    where: accountReadFilter(user),
    select: { id: true, name: true },
    orderBy: { name: "asc" },
    take: 1000,
  });
}

// ---------- Stage settings (ADR-005) ----------

/**
 * The organisation's stages, in order: the open stages of each pipeline in turn (the main one
 * first), then won, then lost (E12-17, E22-05).
 */
export async function getStageConfig(
  db: TenantClient,
  known?: PipelineDef[],
): Promise<StageConfig> {
  const [rows, pipelines] = await Promise.all([
    db.pipelineStage.findMany({
      select: { key: true, name: true, probability: true, order: true, pipelineKey: true },
    }),
    known ?? getPipelines(db),
  ]);
  return buildStageConfig(rows, pipelines);
}

/** The organisation's pipelines, the main one first (E22-05). */
export async function getPipelines(db: TenantClient): Promise<PipelineDef[]> {
  const rows = await db.pipeline.findMany({
    orderBy: [{ order: "asc" }, { createdAt: "asc" }],
    select: { key: true, name: true, order: true, wonName: true, lostName: true },
  });
  // The trigger on Organisation writes the main pipeline; the fallback only serves a database
  // someone edited by hand.
  return rows.length ? rows : [...DEFAULT_PIPELINES];
}

/**
 * The main pipeline's stages on their own (E22-05): what onboarding and an industry pack
 * replace, leaving any other pipeline as it is.
 */
export async function getMainStageConfig(db: TenantClient): Promise<StageConfig> {
  const pipelines = await getPipelines(db);
  const all = await getStageConfig(db, pipelines);
  const main = pickPipeline(pipelines, MAIN_PIPELINE);
  return stagesOfPipeline(all, main.key, main);
}

/**
 * What Settings, Pipeline stages shows (E12-17, E12-18, E22-05, ADMIN only): the organisation's
 * pipelines, and for the one picked every stage in order, whether it still has the standard
 * stages it started with, and how many deals each stage holds, because a stage that holds deals
 * cannot be removed.
 */
export async function getStageSettings(
  user: RbacUser,
  pipelineKey?: string | null,
): Promise<StageSettingsView> {
  assertCan(user, "admin.manage");
  const db = tenantDb(user.organisationId);
  const [all, deals, pipelines, perPipeline, plan] = await Promise.all([
    getStageConfig(db),
    getStageDealCounts(db),
    getPipelines(db),
    db.opportunity.groupBy({ by: ["pipelineKey"], _count: { _all: true } }),
    organisationPlan(user.organisationId).then((p) => p ?? "STARTER"),
  ]);
  const current = pickPipeline(pipelines, pipelineKey);
  const config = stagesOfPipeline(all, current.key, current);
  const dealsIn = new Map(perPipeline.map((p) => [p.pipelineKey, p._count._all]));
  return {
    pipelines: pipelines.map((p) => ({ ...p, deals: dealsIn.get(p.key) ?? 0 })),
    pipeline: current.key,
    pipelineLimit: pipelineLimit(plan),
    stages: [...config],
    customised: current.key !== MAIN_PIPELINE || !isStandardStageList(config),
    deals,
    openDealTotal: Object.entries(deals)
      .filter(([stage]) => isOpenStage(stage))
      .reduce((sum, [, n]) => sum + n, 0),
  };
}

/** How many deals sit in each stage, by key (stages with none are left out). */
export async function getStageDealCounts(db: TenantClient): Promise<Record<StageKey, number>> {
  const held = await db.opportunity.groupBy({ by: ["stage"], _count: { _all: true } });
  return Object.fromEntries(held.map((h) => [h.stage, h._count._all]));
}

/** Every stage's name in the user's organisation, for server-rendered pages. */
export async function getStageLabels(user: RbacUser): Promise<Record<StageKey, string>> {
  return stageLabels(await getStageConfig(tenantDb(user.organisationId)));
}
