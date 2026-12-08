// targets module - writes (E17-03). MANAGER and ADMIN; every change audited.

import "server-only";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { getOrganisationLocale } from "@/lib/organisation";
import { reportingLine } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";
import { teamPeople } from "@/modules/teams/queries";
import { parseInput } from "@/lib/validation";

import { canSetTargets } from "./queries";
import { parsePeriod } from "./service";
import { setTargetSchemaFor } from "./types";

type Saved = { userId?: string; teamId?: string; period: string; amount: number | null };

/**
 * Sets a rep's target for a month or a quarter, in ngwee; a blank amount clears it. One target
 * per rep and period: setting it again replaces it.
 */
export async function setTarget(user: SessionUser, raw: unknown): Promise<Saved> {
  if (!canSetTargets(user)) {
    throw new AppError("FORBIDDEN", "Only managers and admins set targets.");
  }
  const { currency, unit } = await getOrganisationLocale(user.organisationId);
  const input = parseInput(setTargetSchemaFor(currency, unit !== undefined), raw);
  const period = parsePeriod(input.period)!;
  const db = tenantDb(user.organisationId);
  // A manager bounded by a reporting line (E18-02) sets targets only inside it.
  const line = reportingLine(user);
  if (input.teamId) {
    const team = await db.team.findFirst({ where: { id: input.teamId }, select: { id: true } });
    if (!team) {
      throw new AppError("VALIDATION", "Pick a team.", { teamId: "Pick a team." });
    }
    if (line) {
      const people = (await teamPeople(db, input.teamId)) ?? [];
      if (!people.every((id) => line.includes(id))) {
        throw new AppError("FORBIDDEN", "You can set targets only for your own teams.");
      }
    }
  } else {
    const member = await db.membership.findFirst({
      where: { userId: input.userId, active: true },
      select: { userId: true },
    });
    if (!member) {
      throw new AppError("VALIDATION", "Pick an active member.", {
        userId: "Pick an active member.",
      });
    }
    if (line && !line.includes(member.userId)) {
      throw new AppError("FORBIDDEN", "You can set targets only for people in your teams.");
    }
  }
  const who = input.teamId ? { teamId: input.teamId } : { userId: input.userId };
  const existing = await db.target.findMany({
    where: { ...who, periodStart: period.start, periodEnd: period.end },
    select: { id: true, amount: true },
  });
  const before = existing.length ? Number(existing[existing.length - 1]!.amount) : null;
  const after: Saved = { ...who, period: period.key, amount: input.amount };
  await withAudit(
    {
      actor: user,
      entity: "Target",
      entityId: `${input.teamId ? `team:${input.teamId}` : input.userId}:${period.key}`,
      action: input.amount === null ? "DELETE" : existing.length ? "UPDATE" : "CREATE",
      before: before === null ? null : { ...who, period: period.key, amount: before },
      after: input.amount === null ? null : after,
    },
    () =>
      db.$transaction(async (tx) => {
        await tx.target.deleteMany({ where: { id: { in: existing.map((t) => t.id) } } });
        if (input.amount !== null) {
          await tx.target.create({
            data: {
              ...who,
              periodStart: period.start,
              periodEnd: period.end,
              amount: BigInt(input.amount),
            },
          });
        }
      }),
  );
  return after;
}
