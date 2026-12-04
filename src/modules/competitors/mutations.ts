// competitors module - the checked, validated, audited writes (E15-07).

import "server-only";

import { Prisma } from "@prisma/client";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { assertCan, assertRole, canEditRecord } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";
import { parseInput } from "@/lib/validation";
import { recomputeOpportunity } from "@/modules/intelligence/mutations";

import { visibleDeal } from "./queries";
import { competitorPresentFor } from "./service";
import { COMPETITOR_EDITORS, competitorInputSchema, dealCompetitorsSchema } from "./types";

const FIELDS = {
  id: true,
  name: true,
  strengths: true,
  weaknesses: true,
  positioning: true,
  questions: true,
  active: true,
} as const;

function nameTaken(err: unknown, name: string): never {
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
    const message = `There is already a competitor called ${name}.`;
    throw new AppError("VALIDATION", message, { name: message });
  }
  throw err;
}

const blank = (s: string) => s || null;

export async function createCompetitor(user: SessionUser, raw: unknown) {
  assertRole(user, COMPETITOR_EDITORS);
  const db = tenantDb(user.organisationId);
  const data = parseInput(competitorInputSchema, raw);
  return withAudit(
    {
      actor: user,
      entity: "Competitor",
      entityId: (c: { id: string }) => c.id,
      action: "CREATE",
      after: (c: Record<string, unknown>) => c,
    },
    () =>
      db.competitor
        .create({
          data: {
            name: data.name,
            strengths: blank(data.strengths),
            weaknesses: blank(data.weaknesses),
            positioning: blank(data.positioning),
            questions: blank(data.questions),
          },
          select: FIELDS,
        })
        .catch((e: unknown) => nameTaken(e, data.name)),
  );
}

export async function updateCompetitor(user: SessionUser, id: string, raw: unknown) {
  assertRole(user, COMPETITOR_EDITORS);
  const db = tenantDb(user.organisationId);
  const data = parseInput(competitorInputSchema, raw);
  const before = await db.competitor.findUnique({ where: { id: String(id) }, select: FIELDS });
  if (!before) throw new AppError("NOT_FOUND", "That competitor isn't available.");
  return withAudit(
    {
      actor: user,
      entity: "Competitor",
      entityId: before.id,
      action: "UPDATE",
      before,
      after: (c: Record<string, unknown>) => c,
    },
    () =>
      db.competitor
        .update({
          where: { id: before.id },
          data: {
            name: data.name,
            strengths: blank(data.strengths),
            weaknesses: blank(data.weaknesses),
            positioning: blank(data.positioning),
            questions: blank(data.questions),
          },
          select: FIELDS,
        })
        .catch((e: unknown) => nameTaken(e, data.name)),
  );
}

/** Retires or restores a competitor: retired ones are not offered on deals; history stays. */
export async function setCompetitorActive(user: SessionUser, id: string, active: boolean) {
  assertRole(user, COMPETITOR_EDITORS);
  const db = tenantDb(user.organisationId);
  const before = await db.competitor.findUnique({ where: { id: String(id) }, select: FIELDS });
  if (!before) throw new AppError("NOT_FOUND", "That competitor isn't available.");
  return withAudit(
    {
      actor: user,
      entity: "Competitor",
      entityId: before.id,
      action: "UPDATE",
      before: { active: before.active },
      after: { active },
    },
    () => db.competitor.update({ where: { id: before.id }, data: { active }, select: FIELDS }),
  );
}

/**
 * Names the competitors on a deal, replacing the list. competitorPresent follows from it, and
 * the deal is rescored, exactly as the old yes or no switch did.
 */
export async function setDealCompetitors(user: SessionUser, opportunityId: string, raw: unknown) {
  assertCan(user, "records.edit");
  const db = tenantDb(user.organisationId);
  const deal = await visibleDeal(db, user, opportunityId);
  if (!canEditRecord(user, deal)) {
    throw new AppError("FORBIDDEN", "Only the deal's owner or a manager can change it.");
  }
  const { competitorIds } = parseInput(dealCompetitorsSchema, raw);
  const ids = [...new Set(competitorIds)];
  const [current, found] = await Promise.all([
    db.opportunityCompetitor.findMany({
      where: { opportunityId: deal.id },
      select: { competitor: { select: { id: true, name: true } } },
    }),
    db.competitor.findMany({
      where: { id: { in: ids } },
      select: { id: true, name: true, active: true },
    }),
  ]);
  const already = new Set(current.map((c) => c.competitor.id));
  // A retired competitor can stay on a deal that already names it, but is not newly added.
  if (found.length !== ids.length || found.some((c) => !c.active && !already.has(c.id))) {
    const message = "Pick a competitor from the list.";
    throw new AppError("VALIDATION", message, { competitorIds: message });
  }
  const present = competitorPresentFor(ids);
  const result = await withAudit(
    {
      actor: user,
      entity: "Opportunity",
      entityId: deal.id,
      action: "UPDATE",
      before: {
        competitors: current.map((c) => c.competitor.name).sort(),
        competitorPresent: deal.competitorPresent,
      },
      after: { competitors: found.map((c) => c.name).sort(), competitorPresent: present },
    },
    () =>
      db.$transaction(async (tx) => {
        await tx.opportunityCompetitor.deleteMany({ where: { opportunityId: deal.id } });
        if (ids.length) {
          await tx.opportunityCompetitor.createMany({
            data: ids.map((competitorId) => ({ opportunityId: deal.id, competitorId })),
          });
        }
        await tx.opportunity.update({
          where: { id: deal.id },
          data: { competitorPresent: present },
        });
        return { competitorIds: ids, competitorPresent: present };
      }),
  );
  await recomputeOpportunity(db, deal.id);
  return result;
}
