// templates module - writes (E14-04). Each: role check -> zod parse -> withAudit.

import "server-only";

import { Prisma } from "@prisma/client";
import type { z } from "zod";

import type { SessionUser } from "@/lib/auth";
import { withAudit } from "@/lib/audit";
import { tenantDb } from "@/lib/tenant-db";
import { AppError } from "@/lib/errors";
import { assertRole } from "@/lib/rbac";
import { parseInput } from "@/lib/validation";

import {
  TEMPLATE_APPROVERS,
  TEMPLATE_FIELDS,
  TEMPLATE_MANAGERS,
  type SavedTemplate,
} from "./queries";
import { STARTER_TEMPLATES, type StarterTemplate } from "./service";
import { templateIdSchema, templateInputSchema } from "./types";

const NAME_TAKEN = "Another template already has this name.";

type TemplateData = z.output<typeof templateInputSchema>;

/** The parsed form as columns: JSON parts as JSON, or cleared. */
function toData(data: TemplateData) {
  return {
    ...data,
    design: data.design ?? Prisma.DbNull,
    waButtons: data.waButtons ?? Prisma.DbNull,
  };
}

/**
 * APPROVED unless the organisation approves templates and the writer is not a manager or admin:
 * then it waits (PENDING) and reps do not see it until someone approves it.
 */
async function approvalFor(user: SessionUser): Promise<"APPROVED" | "PENDING"> {
  if (TEMPLATE_APPROVERS.includes(user.role)) return "APPROVED";
  const org = await tenantDb(user.organisationId).organisation.findFirst({
    where: { id: user.organisationId },
    select: { templateApproval: true },
  });
  return org?.templateApproval ? "PENDING" : "APPROVED";
}

function waChanged(before: SavedTemplate, data: TemplateData): boolean {
  return (
    before.body !== data.body ||
    (before.waHeader ?? null) !== data.waHeader ||
    (before.waFooter ?? null) !== data.waFooter ||
    JSON.stringify(before.waButtons ?? null) !== JSON.stringify(data.waButtons ?? null)
  );
}

async function assertNameFree(user: SessionUser, name: string, exceptId?: string) {
  const taken = await tenantDb(user.organisationId).messageTemplate.findFirst({
    where: {
      name: { equals: name, mode: "insensitive" },
      NOT: exceptId ? { id: exceptId } : undefined,
    },
    select: { id: true },
  });
  if (taken) throw new AppError("VALIDATION", NAME_TAKEN, { name: NAME_TAKEN });
}

async function findTemplate(user: SessionUser, rawId: unknown): Promise<SavedTemplate> {
  const id = parseInput(templateIdSchema, rawId);
  const found = await tenantDb(user.organisationId).messageTemplate.findFirst({
    where: { id },
    select: TEMPLATE_FIELDS,
  });
  if (!found) throw new AppError("NOT_FOUND", "That template is not available.");
  return found;
}

export async function createTemplate(user: SessionUser, raw: unknown): Promise<SavedTemplate> {
  assertRole(user, TEMPLATE_MANAGERS);
  const data = parseInput(templateInputSchema, raw);
  await assertNameFree(user, data.name);
  const approval = await approvalFor(user);
  return withAudit<SavedTemplate>(
    {
      actor: user,
      entity: "MessageTemplate",
      entityId: (t) => t.id,
      action: "CREATE",
      after: (t: SavedTemplate) => t,
    },
    () =>
      tenantDb(user.organisationId).messageTemplate.create({
        data: {
          ...toData(data),
          createdById: user.id,
          approval,
        },
        select: TEMPLATE_FIELDS,
      }),
  );
}

export async function updateTemplate(
  user: SessionUser,
  rawId: unknown,
  raw: unknown,
): Promise<SavedTemplate> {
  assertRole(user, TEMPLATE_MANAGERS);
  const data = parseInput(templateInputSchema, raw);
  const before = await findTemplate(user, rawId);
  await assertNameFree(user, data.name, before.id);
  const approval = await approvalFor(user);
  return withAudit<SavedTemplate>(
    {
      actor: user,
      entity: "MessageTemplate",
      entityId: before.id,
      action: "UPDATE",
      before,
      after: (t: SavedTemplate) => t,
    },
    () =>
      tenantDb(user.organisationId).messageTemplate.update({
        where: { id: before.id },
        data: {
          ...toData(data),
          approval,
          // Meta reviews the words it approved: a changed WhatsApp template goes back for review.
          ...(before.channel === "WHATSAPP" && waChanged(before, data)
            ? { waStatus: "NOT_SUBMITTED", waReason: null }
            : {}),
        },
        select: TEMPLATE_FIELDS,
      }),
  );
}

/** Switches a template off (composers stop offering it) or back on. */
export async function setTemplateActive(
  user: SessionUser,
  rawId: unknown,
  active: boolean,
): Promise<SavedTemplate> {
  assertRole(user, TEMPLATE_MANAGERS);
  const before = await findTemplate(user, rawId);
  return withAudit<SavedTemplate>(
    {
      actor: user,
      entity: "MessageTemplate",
      entityId: before.id,
      action: "UPDATE",
      before,
      after: (t: SavedTemplate) => t,
    },
    () =>
      tenantDb(user.organisationId).messageTemplate.update({
        where: { id: before.id },
        data: { active: active === true },
        select: TEMPLATE_FIELDS,
      }),
  );
}

export async function deleteTemplate(user: SessionUser, rawId: unknown): Promise<{ id: string }> {
  assertRole(user, TEMPLATE_MANAGERS);
  const before = await findTemplate(user, rawId);
  await withAudit(
    { actor: user, entity: "MessageTemplate", entityId: before.id, action: "DELETE", before },
    () => tenantDb(user.organisationId).messageTemplate.delete({ where: { id: before.id } }),
  );
  return { id: before.id };
}

/**
 * Adds the starter templates the organisation does not have yet (matched by name), so it is
 * safe to run again. Returns how many were added.
 */
export async function addStarterTemplates(
  user: SessionUser,
  /** E22-06: an industry pack passes its own list. */
  templates: readonly StarterTemplate[] = STARTER_TEMPLATES,
): Promise<number> {
  assertRole(user, TEMPLATE_MANAGERS);
  const db = tenantDb(user.organisationId);
  const have = new Set(
    (await db.messageTemplate.findMany({ select: { name: true } })).map((t) =>
      t.name.toLowerCase(),
    ),
  );
  let added = 0;
  for (const starter of templates) {
    if (have.has(starter.name.toLowerCase())) continue;
    await withAudit<SavedTemplate>(
      {
        actor: user,
        entity: "MessageTemplate",
        entityId: (t) => t.id,
        action: "CREATE",
        after: (t: SavedTemplate) => t,
      },
      () =>
        db.messageTemplate.create({
          data: { ...starter, createdById: user.id },
          select: TEMPLATE_FIELDS,
        }),
    );
    added += 1;
  }
  return added;
}
