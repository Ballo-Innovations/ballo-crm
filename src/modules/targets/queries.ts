// targets module - reads (E17-03).

import "server-only";

import { Role } from "@prisma/client";

import type { SessionUser } from "@/lib/auth";
import { assertCan, can, reportingLine } from "@/lib/rbac";
import { tenantDb, type TenantClient } from "@/lib/tenant-db";

import {
  figuresFor,
  periodOptions,
  pickPeriod,
  teamTargetRows,
  totalOf,
  withTarget,
  type TargetDeal,
} from "./service";
import type { Period, TargetsView, TeamTargetRow } from "./types";
import { planTeamTree, teamSubtree } from "@/modules/teams/service";

/** MANAGER and ADMIN set targets (E17-03). */
export function canSetTargets(user: Pick<SessionUser, "role">): boolean {
  return user.role === Role.ADMIN || user.role === Role.MANAGER;
}

/** Each rep's target for exactly this period (the latest when there are several). */
export async function targetsFor(db: TenantClient, period: Period): Promise<Map<string, number>> {
  const rows = await db.target.findMany({
    where: { periodStart: period.start, periodEnd: period.end, userId: { not: null } },
    orderBy: { updatedAt: "asc" },
    select: { userId: true, amount: true },
  });
  return new Map(rows.map((r) => [r.userId!, Number(r.amount)]));
}

/** Each team's target for exactly this period (E18-02). */
export async function teamTargetsFor(
  db: TenantClient,
  period: Period,
): Promise<Map<string, number>> {
  const rows = await db.target.findMany({
    where: { periodStart: period.start, periodEnd: period.end, teamId: { not: null } },
    orderBy: { updatedAt: "asc" },
    select: { teamId: true, amount: true },
  });
  return new Map(rows.map((r) => [r.teamId!, Number(r.amount)]));
}

/**
 * The people whose targets a user sees: everyone for the company-wide roles, a bounded manager's
 * reporting line, or just themselves; narrowed further by a team filter (E18-02). Null = all.
 */
export function targetPeople(user: SessionUser): string[] | null {
  let ids: string[] | null = can(user, "dashboards.executive") ? null : [user.id];
  const line = reportingLine(user);
  if (ids === null && line) ids = [...line];
  if (user.teamFilter) {
    const team = user.teamFilter;
    ids = ids === null ? [...team] : ids.filter((id) => team.includes(id));
  }
  return ids;
}

/**
 * The Forecast page's targets: per rep and in total, target, closed, commit, best case, gap,
 * coverage and status for one period. Managers and the company-wide roles see every seller; a
 * rep sees their own row only.
 */
export async function getTargets(
  user: SessionUser,
  periodKey: string | null | undefined,
  now: Date = new Date(),
): Promise<TargetsView> {
  assertCan(user, "records.view");
  const db = tenantDb(user.organisationId);
  const period = pickPeriod(periodKey, now);
  const people = targetPeople(user);
  const only = people === null ? {} : { ownerId: { in: people } };

  const [targets, teamTargets, teams, deals, members] = await Promise.all([
    targetsFor(db, period),
    teamTargetsFor(db, period),
    db.team.findMany({ select: { id: true, name: true, parentTeamId: true, managerId: true } }),
    db.opportunity.findMany({
      where: {
        closeDate: { gte: period.start, lt: period.end },
        ...only,
      },
      select: {
        ownerId: true,
        stage: true,
        grade: true,
        amount: true,
        weightedValue: true,
        closeDate: true,
      },
    }),
    db.membership.findMany({
      where: { active: true, ...(people === null ? {} : { userId: { in: people } }) },
      select: { userId: true, role: true, teamId: true, user: { select: { name: true } } },
    }),
  ]);

  const byOwner = new Map<string, TargetDeal[]>();
  for (const d of deals) byOwner.set(d.ownerId, [...(byOwner.get(d.ownerId) ?? []), d]);
  // Sellers are reps and managers, plus anyone else who owns deals or has a target.
  const sellers = members.filter(
    (m) =>
      m.role === Role.REP ||
      m.role === Role.MANAGER ||
      byOwner.has(m.userId) ||
      targets.has(m.userId) ||
      m.userId === user.id,
  );
  const rows = sellers
    .map((m) => ({
      userId: m.userId,
      name: m.user.name,
      ...withTarget(figuresFor(byOwner.get(m.userId) ?? [], period), targets.get(m.userId) ?? null),
    }))
    .sort((a, b) => b.closed - a.closed || a.name.localeCompare(b.name));
  // E18-02: per team, the teams this user may see whole: every team, or a bounded manager's tree.
  function teamRows(): TeamTargetRow[] {
    const line = reportingLine(user);
    const visible = line
      ? teamSubtree(
          teams,
          teams.filter((t) => t.managerId === user.id).map((t) => t.id),
        )
      : new Set(teams.map((t) => t.id));
    const tree = planTeamTree(teams).filter((t) => visible.has(t.id));
    const peopleOf = new Map<string, string[]>();
    for (const t of tree) {
      const sub = teamSubtree(teams, [t.id]);
      peopleOf.set(t.id, [
        ...members.filter((m) => m.teamId && sub.has(m.teamId)).map((m) => m.userId),
        ...teams.filter((x) => sub.has(x.id) && x.managerId).map((x) => x.managerId!),
      ]);
    }
    const rowsHere = rows.filter((r) => people === null || people.includes(r.userId));
    const out = teamTargetRows(tree, peopleOf, rowsHere, teamTargets);
    // With a team filter, only that team and the ones below it.
    return user.teamFilter ? out.filter((t) => t.people > 0) : out;
  }
  // A period from a link that is not among the usual six is still offered, so the picker shows it.
  const periods = periodOptions(now);
  if (!periods.some((p) => p.key === period.key)) periods.unshift(period);
  return {
    period,
    periods,
    rows,
    teams: people?.length === 1 && people[0] === user.id ? [] : teamRows(),
    total: totalOf(rows),
    canSet: canSetTargets(user),
  };
}
