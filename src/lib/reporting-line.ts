import "server-only";

import { cache } from "react";

import { reportIdsFor } from "@/modules/teams/service";

import type { SessionUser } from "./auth-session";
import { tenantDb } from "./tenant-db";

/**
 * The user's current team and, for a MANAGER, their reporting line (E18-02), read from the
 * database on every request rather than from the sign-in token, so moving someone between teams
 * or naming a new manager applies on the next page load. One lookup per request.
 */
const lookup = cache(async (organisationId: string, userId: string, isManager: boolean) => {
  const db = tenantDb(organisationId);
  const membership = await db.membership.findFirst({
    where: { userId },
    select: { teamId: true },
  });
  if (!isManager) return { teamId: membership?.teamId ?? null, reportIds: null };
  const teams = await db.team.findMany({
    select: { id: true, name: true, parentTeamId: true, managerId: true },
  });
  if (!teams.some((t) => t.managerId === userId)) {
    return { teamId: membership?.teamId ?? null, reportIds: null };
  }
  const members = await db.membership.findMany({
    where: { teamId: { not: null } },
    select: { userId: true, teamId: true },
  });
  return { teamId: membership?.teamId ?? null, reportIds: reportIdsFor(userId, teams, members) };
});

/** The session user with their team and reporting line as they stand now. */
export async function withReportingLine<U extends SessionUser>(
  user: U,
): Promise<U & { reportIds: string[] | null }> {
  const found = await lookup(user.organisationId, user.id, user.role === "MANAGER");
  return { ...user, teamId: found.teamId, reportIds: found.reportIds };
}
