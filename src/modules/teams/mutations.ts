// teams module - writes (E18-02). ADMIN only. Order per AGENTS.md: role check -> zod parse ->
// withAudit. Moving a person between teams never changes who owns their records.

import "server-only";

import { Prisma } from "@prisma/client";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { assertCan } from "@/lib/rbac";
import { tenantDb, type TenantClient } from "@/lib/tenant-db";
import { parseInput } from "@/lib/validation";

import { wouldCreateCycle } from "./service";
import {
  idSchema,
  memberTeamSchema,
  teamInputSchema,
  territoryInputSchema,
  type TeamInput,
} from "./types";

const TEAM_FIELDS = { id: true, name: true, parentTeamId: true, managerId: true } as const;
type TeamRecord = {
  id: string;
  name: string;
  parentTeamId: string | null;
  managerId: string | null;
};

const duplicateName = (what: string) =>
  new AppError("VALIDATION", `There is already a ${what} with this name.`, {
    name: `There is already a ${what} with this name.`,
  });

function isUniqueClash(err: unknown) {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";
}

/** A manager must be an active ADMIN or MANAGER of this organisation. */
async function assertManager(db: TenantClient, managerId: string | null) {
  if (!managerId) return;
  const m = await db.membership.findFirst({
    where: { userId: managerId, active: true },
    select: { role: true },
  });
  if (!m || (m.role !== "MANAGER" && m.role !== "ADMIN")) {
    throw new AppError("VALIDATION", "Pick an active manager or admin.", {
      managerId: "Pick an active manager or admin.",
    });
  }
}

/** Creates a team, or renames / re-parents / re-manages one. Refuses a loop in the tree. */
export async function saveTeam(user: SessionUser, raw: unknown): Promise<TeamRecord> {
  assertCan(user, "admin.manage");
  const input: TeamInput = parseInput(teamInputSchema, raw);
  const db = tenantDb(user.organisationId);
  const teams = await db.team.findMany({ select: TEAM_FIELDS });
  const before = input.id ? teams.find((t) => t.id === input.id) : undefined;
  if (input.id && !before) throw new AppError("NOT_FOUND", "That team no longer exists.");
  if (input.parentTeamId && !teams.some((t) => t.id === input.parentTeamId)) {
    throw new AppError("VALIDATION", "Pick a team that exists.", {
      parentTeamId: "Pick a team that exists.",
    });
  }
  if (input.id && wouldCreateCycle(teams, input.id, input.parentTeamId)) {
    throw new AppError("VALIDATION", "A team cannot sit inside itself or a team below it.", {
      parentTeamId: "A team cannot sit inside itself or a team below it.",
    });
  }
  await assertManager(db, input.managerId);
  const data = { name: input.name, managerId: input.managerId, parentTeamId: input.parentTeamId };
  try {
    return await withAudit<TeamRecord>(
      {
        actor: user,
        entity: "Team",
        entityId: (t) => t.id,
        action: before ? "UPDATE" : "CREATE",
        before,
        after: (t: TeamRecord) => t,
      },
      () =>
        before
          ? db.team.update({ where: { id: before.id }, data, select: TEAM_FIELDS })
          : db.team.create({ data, select: TEAM_FIELDS }),
    );
  } catch (err) {
    if (isUniqueClash(err)) throw duplicateName("team");
    throw err;
  }
}

/**
 * Deletes a team. Its members are left without a team (their records stay theirs), its nested
 * teams move up to its parent and its territories are left unassigned.
 */
export async function deleteTeam(user: SessionUser, raw: unknown): Promise<{ id: string }> {
  assertCan(user, "admin.manage");
  const { id } = parseInput(idSchema, raw);
  const db = tenantDb(user.organisationId);
  const team = await db.team.findFirst({ where: { id }, select: TEAM_FIELDS });
  if (!team) throw new AppError("NOT_FOUND", "That team no longer exists.");
  const members = await db.membership.findMany({ where: { teamId: id }, select: { userId: true } });
  return withAudit(
    {
      actor: user,
      entity: "Team",
      entityId: id,
      action: "DELETE",
      before: { ...team, members: members.map((m) => m.userId) },
    },
    () =>
      db.$transaction(async (tx) => {
        await tx.team.updateMany({
          where: { parentTeamId: id },
          data: { parentTeamId: team.parentTeamId },
        });
        await tx.membership.updateMany({ where: { teamId: id }, data: { teamId: null } });
        await tx.territory.updateMany({ where: { teamId: id }, data: { teamId: null } });
        await tx.team.deleteMany({ where: { id } });
        return { id };
      }),
  );
}

/** Puts one person in a team (or in none). Ownership of their records does not change. */
export async function setMemberTeam(
  user: SessionUser,
  raw: unknown,
): Promise<{ userId: string; teamId: string | null }> {
  assertCan(user, "admin.manage");
  const { userId, teamId } = parseInput(memberTeamSchema, raw);
  const db = tenantDb(user.organisationId);
  const membership = await db.membership.findFirst({
    where: { userId },
    select: { id: true, teamId: true },
  });
  if (!membership) throw new AppError("NOT_FOUND", "That person is not in this organisation.");
  if (teamId && !(await db.team.findFirst({ where: { id: teamId }, select: { id: true } }))) {
    throw new AppError("VALIDATION", "Pick a team that exists.", {
      teamId: "Pick a team that exists.",
    });
  }
  return withAudit(
    {
      actor: user,
      entity: "TeamMember",
      entityId: userId,
      action: "UPDATE",
      before: { userId, teamId: membership.teamId },
      after: { userId, teamId },
    },
    () => db.$transaction((tx) => placeInTeam(tx, userId, teamId)),
  );
}

/** Writes a person's team on their membership and keeps TeamMember in step. */
export async function placeInTeam(
  tx: TenantClient,
  userId: string,
  teamId: string | null,
): Promise<{ userId: string; teamId: string | null }> {
  await tx.membership.updateMany({ where: { userId }, data: { teamId } });
  await tx.teamMember.deleteMany({ where: { userId, ...(teamId ? { NOT: { teamId } } : {}) } });
  if (teamId) {
    const exists = await tx.teamMember.findFirst({
      where: { userId, teamId },
      select: { id: true },
    });
    if (!exists) await tx.teamMember.create({ data: { userId, teamId } });
  }
  return { userId, teamId };
}

/**
 * The team a user or invite form named: a team id of this organisation, or a team name (case
 * ignored), which is created when new. Blank = no team. Used where a team is typed or filled in
 * by the assistant rather than picked from the list.
 */
export async function resolveTeam(db: TenantClient, value: string | null): Promise<string | null> {
  const v = value?.trim();
  if (!v) return null;
  const found = await db.team.findFirst({
    where: { OR: [{ id: v }, { name: { equals: v, mode: "insensitive" } }] },
    select: { id: true },
  });
  if (found) return found.id;
  try {
    return (await db.team.create({ data: { name: v }, select: { id: true } })).id;
  } catch (err) {
    if (!isUniqueClash(err)) throw err;
    const raced = await db.team.findFirst({ where: { name: v }, select: { id: true } });
    if (!raced) throw err;
    return raced.id;
  }
}

/** Creates or edits a territory: regions, sectors of this organisation, and the team working it. */
export async function saveTerritory(user: SessionUser, raw: unknown) {
  assertCan(user, "admin.manage");
  const input = parseInput(territoryInputSchema, raw);
  const db = tenantDb(user.organisationId);
  const before = input.id ? await db.territory.findFirst({ where: { id: input.id } }) : undefined;
  if (input.id && !before) throw new AppError("NOT_FOUND", "That territory no longer exists.");
  if (!input.regions.length && !input.sectors.length) {
    throw new AppError("VALIDATION", "Add at least one region or sector.", {
      regions: "Add at least one region or sector.",
    });
  }
  if (input.sectors.length) {
    const known = await db.sectorOption.findMany({
      where: { key: { in: input.sectors } },
      select: { key: true },
    });
    if (known.length !== input.sectors.length) {
      throw new AppError("VALIDATION", "Pick sectors from your list.", {
        sectors: "Pick sectors from your list.",
      });
    }
  }
  if (
    input.teamId &&
    !(await db.team.findFirst({ where: { id: input.teamId }, select: { id: true } }))
  ) {
    throw new AppError("VALIDATION", "Pick a team that exists.", {
      teamId: "Pick a team that exists.",
    });
  }
  const data = {
    name: input.name,
    regions: input.regions,
    sectors: input.sectors,
    teamId: input.teamId,
  };
  try {
    return await withAudit(
      {
        actor: user,
        entity: "Territory",
        entityId: (t: { id: string }) => t.id,
        action: before ? "UPDATE" : "CREATE",
        before: before ?? undefined,
        after: (t: { id: string }) => t,
      },
      () =>
        before
          ? db.territory.update({ where: { id: before.id }, data })
          : db.territory.create({ data }),
    );
  } catch (err) {
    if (isUniqueClash(err)) throw duplicateName("territory");
    throw err;
  }
}

export async function deleteTerritory(user: SessionUser, raw: unknown): Promise<{ id: string }> {
  assertCan(user, "admin.manage");
  const { id } = parseInput(idSchema, raw);
  const db = tenantDb(user.organisationId);
  const before = await db.territory.findFirst({ where: { id } });
  if (!before) throw new AppError("NOT_FOUND", "That territory no longer exists.");
  return withAudit(
    { actor: user, entity: "Territory", entityId: id, action: "DELETE", before },
    async () => {
      await db.territory.deleteMany({ where: { id } });
      return { id };
    },
  );
}
