// answers module - writes (E16-02): the questions the knowledge base could not answer.

import "server-only";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { assertRole } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";
import { parseInput } from "@/lib/validation";

import { normaliseQuestion } from "./service";
import { GAP_EDITORS, gapIdSchema, type AskChannel } from "./types";

/**
 * Notes a question nothing answered. Asked again, in any capitals, it is the same gap with one
 * more ask, and a closed gap reopens: the answer that was added did not cover it. A failure to
 * note it never stops the person getting their reply.
 */
export async function recordGap(
  ctx: {
    organisationId: string;
    askedById: string | null;
    channel: AskChannel;
    leadId?: string | null;
  },
  question: string,
  productCode: string | null,
  now: Date = new Date(),
): Promise<void> {
  const normalised = normaliseQuestion(question);
  if (!normalised) return;
  try {
    const db = tenantDb(ctx.organisationId);
    await db.knowledgeGap.upsert({
      where: {
        organisationId_normalised: { organisationId: ctx.organisationId, normalised },
      },
      create: {
        question: question.trim().slice(0, 500),
        normalised,
        askedById: ctx.askedById,
        channel: ctx.channel,
        productCode,
        leadId: ctx.leadId ?? null,
        lastAskedAt: now,
      },
      update: {
        timesAsked: { increment: 1 },
        lastAskedAt: now,
        resolvedAt: null,
        resolvedById: null,
      },
    });
  } catch (err) {
    process.stderr.write(`[answers] could not note a knowledge gap: ${String(err)}\n`);
  }
}

/** Closes a gap once the answer is in the knowledge base. ADMIN and MANAGER. */
export async function resolveGap(user: SessionUser, raw: unknown, now: Date = new Date()) {
  assertRole(user, GAP_EDITORS);
  const { id } = parseInput(gapIdSchema, raw);
  const db = tenantDb(user.organisationId);
  const gap = await db.knowledgeGap.findFirst({ where: { id } });
  if (!gap) throw new AppError("NOT_FOUND", "That question isn't on the list any more.");
  if (gap.resolvedAt) return gap;
  return withAudit(
    {
      actor: user,
      entity: "KnowledgeGap",
      entityId: gap.id,
      action: "resolve",
      before: { resolvedAt: null },
      after: { resolvedAt: now.toISOString(), question: gap.question },
    },
    () =>
      db.knowledgeGap.update({
        where: { id: gap.id },
        data: { resolvedAt: now, resolvedById: user.id },
      }),
  );
}
