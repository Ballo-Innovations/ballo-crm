// teams module - the Team performance page (E18-02): scorecards per person and per team for a
// month or quarter, within what the user may see and an optional team filter.

import "server-only";

import { Role } from "@prisma/client";

import type { SessionUser } from "@/lib/auth";
import { assertCan, reportingLine } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";
import { LOST_STAGE, WON_STAGE } from "@/modules/pipeline/types";
import { targetPeople, targetsFor, teamTargetsFor } from "@/modules/targets/queries";
import { periodOptions, pickPeriod } from "@/modules/targets/service";
import type { Period } from "@/modules/targets/types";

import { rollUp, scorecards, type PersonScorecard, type Scorecard } from "./performance";
import { planTeamTree, teamSubtree } from "./service";

export type TeamLine = {
  teamId: string;
  name: string;
  depth: number;
  people: number;
  managerName: string | null;
  card: Scorecard;
};

export type TeamPerformance = {
  period: Period;
  periods: Period[];
  people: (PersonScorecard & { team: string | null })[];
  teams: TeamLine[];
  total: Scorecard;
};

const DAY = 86_400_000;

export async function getTeamPerformance(
  user: SessionUser,
  periodKey: string | null | undefined,
  now: Date = new Date(),
): Promise<TeamPerformance> {
  assertCan(user, "dashboards.executive");
  const db = tenantDb(user.organisationId);
  const period = pickPeriod(periodKey, now);
  const allowed = targetPeople(user);
  const only = allowed === null ? {} : { in: allowed };

  const [members, teams] = await Promise.all([
    db.membership.findMany({
      where: {
        active: true,
        role: { in: [Role.REP, Role.MANAGER] },
        ...(allowed === null ? {} : { userId: only }),
      },
      select: { userId: true, teamId: true, user: { select: { name: true } } },
      orderBy: { user: { name: "asc" } },
    }),
    db.team.findMany({ select: { id: true, name: true, parentTeamId: true, managerId: true } }),
  ]);
  const ids = members.map((m) => m.userId);
  const [deals, activities, tasks, targets, teamTargets, managers] = await Promise.all([
    db.opportunity.findMany({
      where: {
        ownerId: { in: ids },
        OR: [
          { wonAt: { gte: period.start, lt: period.end } },
          { closeDate: { gte: period.start, lt: period.end } },
          { stage: { notIn: [WON_STAGE, LOST_STAGE] } },
        ],
      },
      select: {
        ownerId: true,
        stage: true,
        amount: true,
        weightedValue: true,
        createdAt: true,
        wonAt: true,
        closeDate: true,
        lastActivityAt: true,
      },
    }),
    db.engagementEvent.findMany({
      where: { createdById: { in: ids }, occurredAt: { gte: new Date(now.getTime() - 30 * DAY) } },
      select: { createdById: true, occurredAt: true },
    }),
    db.task.findMany({
      where: { ownerId: { in: ids }, doneAt: null, dueAt: { lt: now } },
      select: { ownerId: true, dueAt: true, doneAt: true },
    }),
    targetsFor(db, period),
    teamTargetsFor(db, period),
    db.user.findMany({
      where: { id: { in: teams.flatMap((t) => (t.managerId ? [t.managerId] : [])) } },
      select: { id: true, name: true },
    }),
  ]);

  const cards = scorecards(
    {
      people: members.map((m) => ({ id: m.userId, name: m.user.name })),
      deals: deals.map((d) => ({
        ...d,
        amount: Number(d.amount),
        weightedValue: Number(d.weightedValue),
      })),
      activities,
      tasks,
      targets,
    },
    period,
    now,
  );
  const teamName = new Map(teams.map((t) => [t.id, t.name]));
  const teamOf = new Map(members.map((m) => [m.userId, m.teamId]));
  const people = cards
    .map((c) => {
      const t = teamOf.get(c.userId);
      return { ...c, team: t ? (teamName.get(t) ?? null) : null };
    })
    .sort((a, b) => b.won - a.won || a.name.localeCompare(b.name));

  // Teams this user may see whole: every team, or a bounded manager's tree; then a team filter.
  const line = reportingLine(user);
  let visible = line
    ? teamSubtree(
        teams,
        teams.filter((t) => t.managerId === user.id).map((t) => t.id),
      )
    : new Set(teams.map((t) => t.id));
  if (user.teamFilter) {
    const inFilter = new Set(user.teamFilter);
    visible = new Set(
      [...visible].filter((id) => members.some((m) => m.teamId === id && inFilter.has(m.userId))),
    );
  }
  const managerName = new Map(managers.map((m) => [m.id, m.name]));
  const teamLines: TeamLine[] = planTeamTree(teams)
    .filter((t) => visible.has(t.id))
    .map((t) => {
      const sub = teamSubtree(teams, [t.id]);
      const inTeam = new Set([
        ...members.filter((m) => m.teamId && sub.has(m.teamId)).map((m) => m.userId),
        ...teams.filter((x) => sub.has(x.id) && x.managerId).map((x) => x.managerId!),
      ]);
      const rows = cards.filter((c) => inTeam.has(c.userId));
      return {
        teamId: t.id,
        name: t.name,
        depth: t.depth,
        people: rows.length,
        managerName: t.managerId ? (managerName.get(t.managerId) ?? null) : null,
        card: rollUp(rows, teamTargets.get(t.id) ?? null),
      };
    });

  const periods = periodOptions(now);
  if (!periods.some((p) => p.key === period.key)) periods.unshift(period);
  const totalTarget = people.some((p) => p.target !== null)
    ? people.reduce((n, p) => n + (p.target ?? 0), 0)
    : null;
  return { period, periods, people, teams: teamLines, total: rollUp(cards, totalTarget) };
}
