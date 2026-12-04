// knowledge module - the checked, validated, audited write (E15-02).

import "server-only";

import type { Prisma } from "@prisma/client";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { assertRole } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";
import { parseInput } from "@/lib/validation";

import { specsOf } from "./service";
import { KNOWLEDGE_EDITORS, knowledgeInputSchema } from "./types";

/** Saves a product's sheet as written: blank sections stay blank. ADMIN and MANAGER. */
export async function saveKnowledge(
  user: SessionUser,
  code: string,
  raw: unknown,
  opts: { now?: Date } = {},
) {
  assertRole(user, KNOWLEDGE_EDITORS);
  const now = opts.now ?? new Date();
  const db = tenantDb(user.organisationId);
  const data = parseInput(knowledgeInputSchema, raw);
  const before = await db.product.findUnique({
    where: { organisationId_code: { organisationId: user.organisationId, code: String(code) } },
    select: {
      code: true,
      summary: true,
      audience: true,
      benefits: true,
      specs: true,
      sla: true,
      prerequisites: true,
      availability: true,
      faqs: { orderBy: { position: "asc" }, select: { question: true, answer: true } },
    },
  });
  if (!before) throw new AppError("NOT_FOUND", "That product isn't in the catalogue.");
  const blank = (s: string) => s || null;
  return withAudit(
    {
      actor: user,
      entity: "Product",
      entityId: before.code,
      action: "UPDATE",
      before: { ...before, specs: specsOf(before.specs) },
      after: data,
    },
    () =>
      db.$transaction(async (tx) => {
        await tx.productFaq.deleteMany({ where: { productCode: before.code } });
        if (data.faqs.length) {
          await tx.productFaq.createMany({
            data: data.faqs.map((f, position) => ({ ...f, position, productCode: before.code })),
          });
        }
        return tx.product.update({
          where: {
            organisationId_code: { organisationId: user.organisationId, code: before.code },
          },
          data: {
            summary: blank(data.summary),
            audience: blank(data.audience),
            benefits: data.benefits,
            specs: data.specs as unknown as Prisma.InputJsonValue,
            sla: blank(data.sla),
            prerequisites: blank(data.prerequisites),
            availability: blank(data.availability),
            knowledgeUpdatedAt: now,
            knowledgeUpdatedById: user.id,
          },
          select: { code: true, knowledgeUpdatedAt: true },
        });
      }),
  );
}
