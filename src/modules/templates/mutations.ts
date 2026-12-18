// templates module - writes (E14-04). Each: role check -> zod parse -> withAudit.

import "server-only";

import { Prisma, TemplateApproval, TemplateChannel, WhatsAppTemplateStatus } from "@prisma/client";
import { z } from "zod";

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
import { kitFor } from "@/modules/industry/kits";
import { DEFAULT_PACK } from "@/modules/industry/packs";
import { getIndustrySettings } from "@/modules/industry/queries";

import { STARTER_TEMPLATES, templateKey, type StarterTemplate } from "./service";
import { CHANNEL_LABEL, templateIdSchema, templateInputSchema } from "./types";

/** Names are unique per channel: "First hello" may be an SMS and a WhatsApp template. */
export const nameTaken = (channel: TemplateChannel) =>
  `Another ${CHANNEL_LABEL[channel]} template is called this.`;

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

async function assertNameFree(
  user: SessionUser,
  channel: TemplateChannel,
  name: string,
  exceptId?: string,
) {
  const taken = await tenantDb(user.organisationId).messageTemplate.findFirst({
    where: {
      channel,
      name: { equals: name, mode: "insensitive" },
      NOT: exceptId ? { id: exceptId } : undefined,
    },
    select: { id: true },
  });
  if (taken) {
    const message = nameTaken(channel);
    throw new AppError("VALIDATION", message, { name: message });
  }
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
  await assertNameFree(user, data.channel, data.name);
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
  await assertNameFree(user, data.channel, data.name, before.id);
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

/**
 * Deletes a template. The audit row keeps all of it and the sequence steps that sent it, so
 * Undo (restoreTemplate) can bring it back as it was; messages already sent stay as they are.
 */
export async function deleteTemplate(user: SessionUser, rawId: unknown): Promise<{ id: string }> {
  assertRole(user, TEMPLATE_MANAGERS);
  const found = await findTemplate(user, rawId);
  const db = tenantDb(user.organisationId);
  const [row, steps] = await Promise.all([
    db.messageTemplate.findFirstOrThrow({ where: { id: found.id } }),
    db.sequenceStep.findMany({ where: { templateId: found.id }, select: { id: true } }),
  ]);
  const before = { ...row, stepIds: steps.map((s) => s.id) };
  await withAudit(
    { actor: user, entity: "MessageTemplate", entityId: found.id, action: "DELETE", before },
    () => db.messageTemplate.delete({ where: { id: found.id } }),
  );
  return { id: found.id };
}

const nullableText = z.string().nullable().catch(null);
const nullableDate = z
  .string()
  .nullable()
  .catch(null)
  .transform((v) => (v ? new Date(v) : null));

/** A deleted template as its audit row kept it. */
const deletedTemplateSchema = z.object({
  name: z.string().min(1),
  channel: z.enum(TemplateChannel),
  subject: nullableText,
  body: z.string(),
  stageKey: nullableText,
  active: z.boolean(),
  createdById: nullableText,
  createdAt: nullableDate,
  purpose: nullableText,
  language: z.string().catch("en"),
  design: z.unknown().nullable().catch(null),
  approval: z.enum(TemplateApproval),
  approvedById: nullableText,
  approvedAt: nullableDate,
  waName: nullableText,
  waCategory: nullableText,
  waHeader: nullableText,
  waFooter: nullableText,
  waButtons: z.unknown().nullable().catch(null),
  waStatus: z.enum(WhatsAppTemplateStatus),
  waReason: nullableText,
  waSubmittedAt: nullableDate,
  stepIds: z.array(z.string()).catch([]),
});

const json = (v: unknown) =>
  v === null || v === undefined ? Prisma.DbNull : (v as Prisma.InputJsonValue);

/**
 * Brings a deleted template back as it was (Undo after Delete): the same id, so campaigns that
 * name it find it again, and the sequence steps that sent it send it again unless someone picked
 * another template for them meanwhile.
 */
export async function restoreTemplate(user: SessionUser, rawId: unknown): Promise<SavedTemplate> {
  assertRole(user, TEMPLATE_MANAGERS);
  const id = parseInput(templateIdSchema, rawId);
  const db = tenantDb(user.organisationId);
  if (await db.messageTemplate.findFirst({ where: { id }, select: { id: true } })) {
    throw new AppError("CONFLICT", "That template is already back.");
  }
  const log = await db.auditLog.findFirst({
    where: { entity: "MessageTemplate", entityId: id, action: "DELETE" },
    orderBy: { at: "desc" },
    select: { before: true },
  });
  const parsed = deletedTemplateSchema.safeParse(log?.before);
  if (!parsed.success) {
    throw new AppError("NOT_FOUND", "That template can no longer be brought back.");
  }
  const { stepIds, createdAt, design, waButtons, ...t } = parsed.data;
  await assertNameFree(user, t.channel, t.name);
  return withAudit<SavedTemplate>(
    {
      actor: user,
      entity: "MessageTemplate",
      entityId: id,
      action: "CREATE",
      after: (r: SavedTemplate) => r,
    },
    async () => {
      const restored = await db.messageTemplate.create({
        data: {
          ...t,
          id,
          ...(createdAt ? { createdAt } : {}),
          design: json(design),
          waButtons: json(waButtons),
        },
        select: TEMPLATE_FIELDS,
      });
      if (stepIds.length) {
        await db.sequenceStep.updateMany({
          where: { id: { in: stepIds }, templateId: null },
          data: { templateId: id },
        });
      }
      return restored;
    },
  );
}

/**
 * Adds the starter templates the organisation does not have yet (matched by channel and name),
 * so it is safe to run again. Returns how many were added.
 */
export async function addStarterTemplates(
  user: SessionUser,
  /** E22-06: an industry pack passes its own list. */
  templates: readonly StarterTemplate[] = STARTER_TEMPLATES,
): Promise<number> {
  assertRole(user, TEMPLATE_MANAGERS);
  const db = tenantDb(user.organisationId);
  // Matched by channel and name without a channel typed in, so "SMS: first hello" kept from
  // before names were unique per channel counts as the SMS "First hello".
  const have = new Set(
    (await db.messageTemplate.findMany({ select: { name: true, channel: true } })).map((t) =>
      templateKey(t.channel, t.name),
    ),
  );
  let added = 0;
  for (const starter of templates) {
    const key = templateKey(starter.channel, starter.name);
    if (have.has(key)) continue;
    have.add(key);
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

/**
 * The starter set in the organisation's words: its industry pack's templates (an enquiry reply
 * and a tour invitation for a school), or the general three a channel for a business.
 */
export function starterSetFor(pack: string): readonly StarterTemplate[] {
  const kit = kitFor(pack).templates;
  return pack === DEFAULT_PACK || !kit.length ? STARTER_TEMPLATES : kit;
}

/** Adds the organisation's starter set (see starterSetFor), once. */
export async function addStarterSet(user: SessionUser): Promise<number> {
  assertRole(user, TEMPLATE_MANAGERS);
  const { pack } = await getIndustrySettings(user.organisationId);
  return addStarterTemplates(user, starterSetFor(pack));
}
