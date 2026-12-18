import "server-only";

// reports module - reads (E17-07): each source loads at most ROW_CAP records the viewer may
// see (the same role filters as the lists), flattened to the source's fields.

import { assertCan, accountReadFilter, opportunityReadFilter, type RbacUser } from "@/lib/rbac";
import type { SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { getOrganisationLocale } from "@/lib/organisation";
import { tenantDb, type TenantClient } from "@/lib/tenant-db";
import { getIndustryView } from "@/modules/industry/queries";
import { getStageConfig, leadReadFilter } from "@/modules/pipeline/queries";
import { stageLabels } from "@/modules/pipeline/service";
import { listSectorOptions } from "@/modules/sectors/queries";
import { sectorName, sectorNames } from "@/modules/sectors/service";

import { parseDefinition, runOnRows, reportCsv } from "./service";
import {
  ROW_CAP,
  definitionSchema,
  type ReportDefinition,
  type ReportLabels,
  type ReportResult,
  type ReportRow,
  type ReportSource,
  type SavedReportRow,
} from "./types";

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

async function memberNames(db: TenantClient): Promise<Map<string, string>> {
  const members = await db.membership.findMany({
    select: { user: { select: { id: true, name: true } } },
  });
  return new Map(members.map((m) => [m.user.id, m.user.name]));
}

/** The source's rows the user may see, newest first, at most ROW_CAP + 1 (to tell it was capped). */
export async function loadRows(user: RbacUser, source: ReportSource): Promise<ReportRow[]> {
  const db = tenantDb(user.organisationId);
  const take = ROW_CAP + 1;
  const orderBy = { createdAt: "desc" } as const;
  const sectors = sectorNames(await listSectorOptions(db));
  const sectorOf = (key: string | null) => (key ? sectorName(sectors, key) : null);
  switch (source) {
    case "leads": {
      const [rows, names] = await Promise.all([
        db.lead.findMany({
          where: await leadReadFilter(user),
          orderBy,
          take,
          select: {
            company: true,
            contactName: true,
            status: true,
            sector: true,
            channel: true,
            source: true,
            ownerId: true,
            createdAt: true,
          },
        }),
        memberNames(db),
      ]);
      return rows.map(({ ownerId, createdAt, sector, ...r }) => ({
        ...r,
        sector: sectorOf(sector),
        owner: ownerId ? (names.get(ownerId) ?? null) : null,
        createdAt: iso(createdAt),
      }));
    }
    case "deals": {
      const rows = await db.opportunity.findMany({
        where: opportunityReadFilter(user),
        orderBy,
        take,
        select: {
          name: true,
          stage: true,
          grade: true,
          amount: true,
          weightedValue: true,
          score: true,
          closeDate: true,
          createdAt: true,
          account: { select: { name: true, sector: true } },
          owner: { select: { name: true } },
        },
      });
      return rows.map((r) => ({
        name: r.name,
        account: r.account.name,
        stage: r.stage,
        grade: r.grade,
        sector: sectorOf(r.account.sector),
        amount: r.amount,
        weightedValue: r.weightedValue,
        score: r.score,
        owner: r.owner.name,
        closeDate: iso(r.closeDate),
        createdAt: iso(r.createdAt),
      }));
    }
    case "accounts": {
      const rows = await db.account.findMany({
        where: accountReadFilter(user),
        orderBy,
        take,
        select: {
          name: true,
          sector: true,
          tier: true,
          lifecycle: true,
          city: true,
          engagementScore: true,
          createdAt: true,
          owner: { select: { name: true } },
        },
      });
      return rows.map((r) => ({
        ...r,
        sector: sectorOf(r.sector),
        owner: r.owner.name,
        createdAt: iso(r.createdAt),
      }));
    }
    case "activities": {
      const rows = await db.engagementEvent.findMany({
        where: { account: accountReadFilter(user) },
        orderBy: { occurredAt: "desc" },
        take,
        select: {
          title: true,
          type: true,
          occurredAt: true,
          account: { select: { name: true, sector: true } },
        },
      });
      return rows.map((r) => ({
        title: r.title,
        type: r.type,
        account: r.account.name,
        sector: sectorOf(r.account.sector),
        occurredAt: iso(r.occurredAt),
      }));
    }
    case "contracts": {
      const rows = await db.contract.findMany({
        where: { account: accountReadFilter(user) },
        orderBy: { endDate: "asc" },
        take,
        select: {
          title: true,
          status: true,
          annualValue: true,
          startDate: true,
          endDate: true,
          account: { select: { name: true } },
        },
      });
      return rows.map((r) => ({
        title: r.title,
        account: r.account.name,
        status: r.status,
        annualValue: r.annualValue,
        startDate: iso(r.startDate),
        endDate: iso(r.endDate),
      }));
    }
    case "quotes": {
      const rows = await db.quote.findMany({
        where: { opportunity: opportunityReadFilter(user) },
        orderBy,
        take,
        select: {
          number: true,
          status: true,
          total: true,
          createdAt: true,
          opportunity: { select: { name: true, account: { select: { name: true } } } },
        },
      });
      return rows.map((r) => ({
        number: r.number,
        deal: r.opportunity.name,
        account: r.opportunity.account.name,
        status: r.status,
        total: r.total,
        createdAt: iso(r.createdAt),
      }));
    }
  }
}

/**
 * Page review: the organisation's names for the keys each source stores, so a report reads
 * "Sounding out" where the stage is QUALIFY, and an activity type, tier or lifecycle in the
 * organisation's own words.
 */
export async function reportLabels(
  user: Pick<RbacUser, "organisationId">,
): Promise<Record<ReportSource, ReportLabels>> {
  const [stages, industry] = await Promise.all([
    getStageConfig(tenantDb(user.organisationId)),
    getIndustryView(user.organisationId),
  ]);
  const words = industry.vocabulary.labels;
  return {
    leads: {},
    deals: { stage: stageLabels(stages) },
    accounts: { tier: words.tier, lifecycle: words.lifecycle },
    activities: { type: words.engagementType },
    contracts: {},
    quotes: {},
  };
}

/** Runs a definition for the user: one page of rows and the groups. */
export async function runReport(user: SessionUser, raw: unknown, page = 1): Promise<ReportResult> {
  assertCan(user, "records.view");
  const def = parseDefinition(raw);
  const rows = await loadRows(user, def.source);
  return runOnRows(rows.slice(0, ROW_CAP), def, page, {
    capped: rows.length > ROW_CAP,
    currency: await getOrganisationLocale(user.organisationId),
  });
}

/** The report as CSV, for the export route, its headers in the organisation's words. */
export async function reportCsvFor(user: SessionUser, def: ReportDefinition): Promise<string> {
  assertCan(user, "records.view");
  const [rows, locale, industry] = await Promise.all([
    loadRows(user, def.source),
    getOrganisationLocale(user.organisationId),
    getIndustryView(user.organisationId),
  ]);
  return reportCsv(rows.slice(0, ROW_CAP), def, locale, industry.vocabulary);
}

function toRow(
  r: {
    id: string;
    name: string;
    shared: boolean;
    ownerId: string;
    definition: unknown;
    updatedAt: Date;
  },
  user: SessionUser,
  names: Map<string, string>,
): SavedReportRow | null {
  const def = definitionSchema.safeParse(r.definition);
  if (!def.success) return null;
  return {
    id: r.id,
    name: r.name,
    shared: r.shared,
    mine: r.ownerId === user.id,
    owner: names.get(r.ownerId) ?? "Someone",
    definition: def.data,
    updatedAt: r.updatedAt,
  };
}

const REPORT_FIELDS = {
  id: true,
  name: true,
  shared: true,
  ownerId: true,
  definition: true,
  updatedAt: true,
} as const;

/** The user's own reports and those shared with the organisation, newest first. */
export async function listReports(user: SessionUser): Promise<SavedReportRow[]> {
  const db = tenantDb(user.organisationId);
  const [rows, names] = await Promise.all([
    db.savedReport.findMany({
      where: { OR: [{ ownerId: user.id }, { shared: true }] },
      orderBy: { updatedAt: "desc" },
      select: REPORT_FIELDS,
    }),
    memberNames(db),
  ]);
  return rows.map((r) => toRow(r, user, names)).filter((r): r is SavedReportRow => !!r);
}

/** One saved report the user may open. */
export async function getReport(user: SessionUser, id: string): Promise<SavedReportRow> {
  const db = tenantDb(user.organisationId);
  const r = await db.savedReport.findFirst({
    where: { id, OR: [{ ownerId: user.id }, { shared: true }] },
    select: REPORT_FIELDS,
  });
  const row = r ? toRow(r, user, await memberNames(db)) : null;
  if (!row) throw new AppError("NOT_FOUND", "That report isn't available.");
  return row;
}

/** The pinned reports the user can open, run, for the dashboard. */
export async function pinnedReports(
  user: SessionUser,
): Promise<{ report: SavedReportRow; result: ReportResult }[]> {
  const pinned = (await listReports(user)).filter((r) => r.mine && r.definition.pinned).slice(0, 4);
  const bySource = new Map<ReportSource, Promise<ReportRow[]>>();
  return Promise.all(
    pinned.map(async (report) => {
      const s = report.definition.source;
      if (!bySource.has(s)) bySource.set(s, loadRows(user, s));
      const rows = await bySource.get(s)!;
      return {
        report,
        result: runOnRows(rows.slice(0, ROW_CAP), report.definition, 1, {
          capped: rows.length > ROW_CAP,
          currency: await getOrganisationLocale(user.organisationId),
        }),
      };
    }),
  );
}
