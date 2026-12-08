// teams module - reads (E18-02). Everything goes through the tenant client.

import "server-only";

import { assertCan, type RbacUser } from "@/lib/rbac";
import { tenantDb, type TenantClient } from "@/lib/tenant-db";

import { planTeamTree, teamSubtree } from "./service";
import type { TeamOption, TeamsSettings, TerritoryRow } from "./types";

const TEAM_FIELDS = { id: true, name: true, parentTeamId: true, managerId: true } as const;

/** Settings, Teams (ADMIN only): the tree, territories and everyone who can be placed. */
export async function getTeamsSettings(user: RbacUser): Promise<TeamsSettings> {
  assertCan(user, "admin.manage");
  const db = tenantDb(user.organisationId);
  const [teams, territories, members, sectors] = await Promise.all([
    db.team.findMany({ select: TEAM_FIELDS }),
    db.territory.findMany({ orderBy: { name: "asc" } }),
    db.membership.findMany({
      select: {
        role: true,
        active: true,
        teamId: true,
        user: { select: { id: true, name: true } },
      },
      orderBy: { user: { name: "asc" } },
    }),
    db.sectorOption.findMany({
      where: { archived: false },
      select: { key: true, name: true },
      orderBy: [{ order: "asc" }, { key: "asc" }],
    }),
  ]);
  const people = members.map((m) => ({
    id: m.user.id,
    name: m.user.name,
    role: m.role,
    active: m.active,
    teamId: m.teamId,
  }));
  const nameOfPerson = new Map(people.map((p) => [p.id, p.name]));
  const nameOfTeam = new Map(teams.map((t) => [t.id, t.name]));
  const territoryRows: TerritoryRow[] = territories.map((t) => ({
    id: t.id,
    name: t.name,
    regions: t.regions,
    sectors: t.sectors,
    teamId: t.teamId,
    teamName: t.teamId ? (nameOfTeam.get(t.teamId) ?? null) : null,
  }));
  return {
    teams: planTeamTree(teams).map((t) => ({
      id: t.id,
      name: t.name,
      depth: t.depth,
      parentTeamId: t.parentTeamId,
      parentName: t.parentTeamId ? (nameOfTeam.get(t.parentTeamId) ?? null) : null,
      managerId: t.managerId,
      managerName: t.managerId ? (nameOfPerson.get(t.managerId) ?? null) : null,
      members: people
        .filter((p) => p.teamId === t.id)
        .map(({ id, name, role, active }) => ({ id, name, role, active })),
      territories: territoryRows.filter((r) => r.teamId === t.id).map((r) => r.name),
    })),
    territories: territoryRows,
    people,
    sectors,
  };
}

/** Every team in tree order, for team filters and pickers. Empty when the organisation has none. */
export async function listTeamOptions(
  user: Pick<RbacUser, "organisationId">,
): Promise<TeamOption[]> {
  const teams = await tenantDb(user.organisationId).team.findMany({ select: TEAM_FIELDS });
  return planTeamTree(teams).map(({ id, name, depth }) => ({ id, name, depth }));
}

/**
 * The people a team filter stands for: the members of the team and of every team nested below,
 * and those teams' managers. Null when the team does not exist in this organisation.
 */
export async function teamPeople(db: TenantClient, teamId: string): Promise<string[] | null> {
  const teams = await db.team.findMany({ select: TEAM_FIELDS });
  if (!teams.some((t) => t.id === teamId)) return null;
  const subtree = teamSubtree(teams, [teamId]);
  const members = await db.membership.findMany({
    where: { teamId: { in: [...subtree] } },
    select: { userId: true },
  });
  const ids = new Set(members.map((m) => m.userId));
  for (const t of teams) if (subtree.has(t.id) && t.managerId) ids.add(t.managerId);
  return [...ids];
}

/** `teamPeople` for the signed-in user's organisation; unknown team = nobody. */
export async function ownersInTeam(
  user: Pick<RbacUser, "organisationId">,
  teamId: string,
): Promise<string[]> {
  return (await teamPeople(tenantDb(user.organisationId), teamId)) ?? [];
}

/**
 * A page's `?team=` filter (E18-02): the user narrowed to that team's people, and the team id
 * when it is one of this organisation's. An unknown or blank team is ignored, not an error.
 */
export async function scopeToTeam<U extends RbacUser>(
  user: U,
  teamParam: string | string[] | undefined | null,
): Promise<{ user: U; teamId: string | null; teams: TeamOption[] }> {
  const teams = await listTeamOptions(user);
  const wanted = typeof teamParam === "string" ? teamParam : null;
  if (!wanted || !teams.some((t) => t.id === wanted)) return { user, teamId: null, teams };
  const people = (await teamPeople(tenantDb(user.organisationId), wanted)) ?? [];
  return { user: { ...user, teamFilter: people }, teamId: wanted, teams };
}
