// playbook module - the checked, validated, audited writes (E15-08).

import "server-only";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { assertCan, assertRole, canEditRecord } from "@/lib/rbac";
import { tenantDb, type TenantClient } from "@/lib/tenant-db";
import { parseInput } from "@/lib/validation";
import { getStageConfig } from "@/modules/pipeline/queries";
import { assertSectorOffered } from "@/modules/sectors/queries";

import { visiblePlaybookDeal } from "./queries";
import { questionsOf } from "./service";
import {
  PLAYBOOK_EDITORS,
  discoveryAnswerSchema,
  guideInputSchema,
  objectionInputSchema,
} from "./types";

const OBJECTION_FIELDS = {
  id: true,
  text: true,
  answer: true,
  productCode: true,
  sector: true,
} as const;

async function knownProduct(db: TenantClient, code: string | null | undefined, field: string) {
  if (!code) return null;
  const p = await db.product.findFirst({ where: { code }, select: { code: true } });
  if (!p) {
    const message = "Pick a product from the list.";
    throw new AppError("VALIDATION", message, { [field]: message });
  }
  return p.code;
}

export async function createObjection(user: SessionUser, raw: unknown) {
  assertRole(user, PLAYBOOK_EDITORS);
  const db = tenantDb(user.organisationId);
  const data = parseInput(objectionInputSchema, raw);
  if (data.sector) await assertSectorOffered(db, data.sector);
  const productCode = await knownProduct(db, data.productCode, "productCode");
  return withAudit(
    {
      actor: user,
      entity: "Objection",
      entityId: (o: { id: string }) => o.id,
      action: "CREATE",
      after: (o: Record<string, unknown>) => o,
    },
    () =>
      db.objection.create({
        data: { text: data.text, answer: data.answer, productCode, sector: data.sector ?? null },
        select: OBJECTION_FIELDS,
      }),
  );
}

async function existingObjection(db: TenantClient, id: string) {
  const before = await db.objection.findUnique({
    where: { id: String(id) },
    select: OBJECTION_FIELDS,
  });
  if (!before) throw new AppError("NOT_FOUND", "That objection isn't available.");
  return before;
}

export async function updateObjection(user: SessionUser, id: string, raw: unknown) {
  assertRole(user, PLAYBOOK_EDITORS);
  const db = tenantDb(user.organisationId);
  const data = parseInput(objectionInputSchema, raw);
  const before = await existingObjection(db, id);
  if (data.sector) await assertSectorOffered(db, data.sector, { current: before.sector });
  const productCode = await knownProduct(db, data.productCode, "productCode");
  return withAudit(
    {
      actor: user,
      entity: "Objection",
      entityId: before.id,
      action: "UPDATE",
      before,
      after: (o: Record<string, unknown>) => o,
    },
    () =>
      db.objection.update({
        where: { id: before.id },
        data: { text: data.text, answer: data.answer, productCode, sector: data.sector ?? null },
        select: OBJECTION_FIELDS,
      }),
  );
}

export async function deleteObjection(user: SessionUser, id: string) {
  assertRole(user, PLAYBOOK_EDITORS);
  const db = tenantDb(user.organisationId);
  const before = await existingObjection(db, id);
  return withAudit(
    { actor: user, entity: "Objection", entityId: before.id, action: "DELETE", before },
    () => db.objection.delete({ where: { id: before.id }, select: { id: true } }),
  );
}

/**
 * Saves the questions for one product at one stage, replacing the list. No questions removes
 * the guide; answers already given on deals stay.
 */
export async function saveGuide(user: SessionUser, raw: unknown) {
  assertRole(user, PLAYBOOK_EDITORS);
  const db = tenantDb(user.organisationId);
  const data = parseInput(guideInputSchema, raw);
  const productCode = (await knownProduct(db, data.productCode, "productCode"))!;
  // E12-17: a guide is for one of the organisation's own stages.
  if (!(await getStageConfig(db)).some((s) => s.stage === data.stageKey)) {
    const message = "Pick an open stage.";
    throw new AppError("VALIDATION", message, { stageKey: message });
  }
  const key = {
    organisationId_productCode_stageKey: {
      organisationId: user.organisationId,
      productCode,
      stageKey: data.stageKey,
    },
  };
  const before = await db.discoveryGuide.findUnique({
    where: key,
    select: { id: true, questions: true },
  });
  if (!data.questions.length) {
    if (!before) return null;
    await withAudit(
      {
        actor: user,
        entity: "DiscoveryGuide",
        entityId: before.id,
        action: "DELETE",
        before: { productCode, stageKey: data.stageKey, questions: questionsOf(before.questions) },
      },
      () => db.discoveryGuide.delete({ where: { id: before.id }, select: { id: true } }),
    );
    return null;
  }
  return withAudit(
    {
      actor: user,
      entity: "DiscoveryGuide",
      entityId: (g: { id: string }) => g.id,
      action: before ? "UPDATE" : "CREATE",
      before: before
        ? { productCode, stageKey: data.stageKey, questions: questionsOf(before.questions) }
        : undefined,
      after: { productCode, stageKey: data.stageKey, questions: data.questions },
    },
    () =>
      db.discoveryGuide.upsert({
        where: key,
        update: { questions: data.questions },
        create: { productCode, stageKey: data.stageKey, questions: data.questions },
        select: { id: true, productCode: true, stageKey: true, questions: true },
      }),
  );
}

/**
 * Ticks a discovery question off on a deal with what the buyer said, or changes the answer.
 * Each save is noted on the deal's timeline. The deal's owner, a manager or an admin.
 */
export async function saveDiscoveryAnswer(
  user: SessionUser,
  opportunityId: string,
  raw: unknown,
  opts: { now?: Date } = {},
) {
  assertCan(user, "records.edit");
  const now = opts.now ?? new Date();
  const db = tenantDb(user.organisationId);
  const deal = await visiblePlaybookDeal(db, user, opportunityId);
  if (!canEditRecord(user, deal)) {
    throw new AppError("FORBIDDEN", "Only the deal's owner or a manager can change it.");
  }
  const data = parseInput(discoveryAnswerSchema, raw);
  const guideId = data.guideId
    ? ((await db.discoveryGuide.findUnique({ where: { id: data.guideId }, select: { id: true } }))
        ?.id ?? null)
    : null;
  const before = await db.discoveryAnswer.findUnique({
    where: { opportunityId_question: { opportunityId: deal.id, question: data.question } },
    select: { id: true, answer: true },
  });
  return withAudit(
    {
      actor: user,
      entity: "DiscoveryAnswer",
      entityId: (a: { id: string }) => a.id,
      action: before ? "UPDATE" : "CREATE",
      before: before ? { question: data.question, answer: before.answer } : undefined,
      after: { opportunityId: deal.id, question: data.question, answer: data.answer },
    },
    () =>
      db.$transaction(async (tx) => {
        const saved = await tx.discoveryAnswer.upsert({
          where: { opportunityId_question: { opportunityId: deal.id, question: data.question } },
          update: { answer: data.answer, answeredById: user.id, answeredAt: now, guideId },
          create: {
            opportunityId: deal.id,
            question: data.question,
            answer: data.answer,
            guideId,
            answeredById: user.id,
            answeredAt: now,
          },
          select: { id: true, question: true, answer: true },
        });
        await tx.engagementEvent.create({
          data: {
            accountId: deal.accountId,
            opportunityId: deal.id,
            type: "NOTE",
            title: `Discovery: ${data.question}`,
            body: data.answer || null,
            occurredAt: now,
            createdById: user.id,
            meta: { discoveryAnswerId: saved.id },
          },
        });
        await tx.opportunity.update({ where: { id: deal.id }, data: { lastActivityAt: now } });
        return saved;
      }),
  );
}

/** Unticks a question on a deal: the answer goes, the timeline note of it stays. */
export async function clearDiscoveryAnswer(
  user: SessionUser,
  opportunityId: string,
  question: string,
) {
  assertCan(user, "records.edit");
  const db = tenantDb(user.organisationId);
  const deal = await visiblePlaybookDeal(db, user, opportunityId);
  if (!canEditRecord(user, deal)) {
    throw new AppError("FORBIDDEN", "Only the deal's owner or a manager can change it.");
  }
  const before = await db.discoveryAnswer.findUnique({
    where: { opportunityId_question: { opportunityId: deal.id, question: String(question) } },
    select: { id: true, question: true, answer: true },
  });
  if (!before) return null;
  return withAudit(
    {
      actor: user,
      entity: "DiscoveryAnswer",
      entityId: before.id,
      action: "DELETE",
      before: { opportunityId: deal.id, question: before.question, answer: before.answer },
    },
    () => db.discoveryAnswer.delete({ where: { id: before.id }, select: { id: true } }),
  );
}
