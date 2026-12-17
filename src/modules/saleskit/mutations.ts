// saleskit module - writes that join two parts of the kit (page review, 16 Dec 2026). Each part
// is the checked, validated, audited write of its own module.

import "server-only";

import type { SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { assertRole, canEditRecord } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";
import { parseInput } from "@/lib/validation";
import { resolveGap } from "@/modules/answers/mutations";
import { GAP_EDITORS } from "@/modules/answers/types";
import { createCompetitor, setDealCompetitors } from "@/modules/competitors/mutations";
import { visibleDeal } from "@/modules/competitors/queries";
import { COMPETITOR_EDITORS } from "@/modules/competitors/types";
import { featureEnabled } from "@/modules/industry/queries";
import { createObjection } from "@/modules/playbook/mutations";
import { PLAYBOOK_EDITORS } from "@/modules/playbook/types";

import { answerGapSchema, battlecardOnDealSchema } from "./types";

/** The most competitors one deal names (the competitors module's own limit). */
const MAX_NAMED = 10;

/** Who may answer a question someone asked: those who keep the playbook and close questions. */
const GAP_ANSWERERS = PLAYBOOK_EDITORS.filter((r) => GAP_EDITORS.includes(r));

/**
 * A new battlecard written from a deal's Sales kit tab: the competitor is added to the list and
 * named on the deal at once (and the deal is rescored, as naming one always does). Admins and
 * managers, on a deal they may change, while competitors are switched on.
 */
export async function createBattlecardOnDeal(
  user: SessionUser,
  opportunityId: string,
  raw: unknown,
) {
  assertRole(user, COMPETITOR_EDITORS);
  if (!(await featureEnabled(user.organisationId, "competitors"))) {
    throw new AppError("NOT_FOUND", "Competitors are switched off for your organisation.");
  }
  const db = tenantDb(user.organisationId);
  const deal = await visibleDeal(db, user, opportunityId);
  if (!canEditRecord(user, deal)) {
    throw new AppError("FORBIDDEN", "Only its owner or a manager can change this.");
  }
  const input = parseInput(battlecardOnDealSchema, raw);
  const named = await db.opportunityCompetitor.findMany({
    where: { opportunityId: deal.id },
    select: { competitorId: true },
  });
  if (named.length >= MAX_NAMED) {
    const message = `Name up to ${MAX_NAMED} competitors.`;
    throw new AppError("VALIDATION", message, { name: message });
  }
  const created = await createCompetitor(user, input);
  await setDealCompetitors(user, deal.id, {
    competitorIds: [...named.map((n) => n.competitorId), created.id],
  });
  return created;
}

/**
 * An answer written for a question someone asked ("Asked but not answered" in the Kit
 * library): the objection answer is added and the question marked as answered.
 */
export async function answerGap(user: SessionUser, raw: unknown) {
  assertRole(user, GAP_ANSWERERS);
  const input = parseInput(answerGapSchema, raw);
  const gap = await tenantDb(user.organisationId).knowledgeGap.findFirst({
    where: { id: input.gapId },
    select: { id: true },
  });
  if (!gap) throw new AppError("NOT_FOUND", "That question isn't on the list any more.");
  const objection = await createObjection(user, input.objection);
  await resolveGap(user, { id: gap.id });
  return objection;
}
