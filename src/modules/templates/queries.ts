// templates module - reads (E14-04). Every read goes through tenantDb for one organisation.

import "server-only";

import { Role, type Prisma } from "@prisma/client";

import { getOrganisationLocale } from "@/lib/organisation";
import { tenantDb } from "@/lib/tenant-db";
import { AppError } from "@/lib/errors";
import {
  accountReadFilter,
  assertCan,
  assertRole,
  opportunityReadFilter,
  type RbacUser,
} from "@/lib/rbac";
import { parseInput } from "@/lib/validation";
import { leadReadFilter } from "@/modules/pipeline/queries";
import { OPEN_STAGES } from "@/modules/pipeline/types";

import { fieldLabel, mergeTemplate, templatesFor, type MergeContext } from "./service";
import {
  composerQuerySchema,
  templateIdSchema,
  templateSubjectSchema,
  type ResolvedTemplate,
  type TemplateRow,
  type TemplateSubject,
} from "./types";

/** Who may add, change, switch off and delete templates. */
export const TEMPLATE_MANAGERS: readonly Role[] = [Role.ADMIN, Role.MANAGER];

export const TEMPLATE_FIELDS = {
  id: true,
  name: true,
  channel: true,
  subject: true,
  body: true,
  stageKey: true,
  active: true,
  updatedAt: true,
} as const;

export type SavedTemplate = Prisma.MessageTemplateGetPayload<{ select: typeof TEMPLATE_FIELDS }>;

export function toTemplateRow(t: SavedTemplate): TemplateRow {
  return {
    ...t,
    stageKey: t.stageKey as TemplateRow["stageKey"],
    updatedAt: t.updatedAt.toISOString(),
  };
}

/** Every template, switched off ones too, for the people who manage them. */
export async function listTemplates(user: RbacUser): Promise<TemplateRow[]> {
  assertRole(user, TEMPLATE_MANAGERS);
  const rows = await tenantDb(user.organisationId).messageTemplate.findMany({
    select: TEMPLATE_FIELDS,
    orderBy: [{ channel: "asc" }, { name: "asc" }],
  });
  return rows.map(toTemplateRow);
}

/** The templates a composer offers for a channel and, when the record has one, its stage. */
export async function listComposerTemplates(user: RbacUser, raw: unknown): Promise<TemplateRow[]> {
  assertCan(user, "engagement.log");
  const want = parseInput(composerQuerySchema, raw);
  const rows = await tenantDb(user.organisationId).messageTemplate.findMany({
    where: { active: true, channel: want.channel },
    select: TEMPLATE_FIELDS,
  });
  return templatesFor(rows, want).map(toTemplateRow);
}

const firstName = (name: string | null | undefined) => name?.trim().split(/\s+/)[0] ?? null;

/** The newest open deal's product and amount speak for a contact's account. */
const DEAL_FIELDS = { productCodes: true, amount: true } as const;

async function productName(user: RbacUser, codes: readonly string[]): Promise<string | null> {
  const code = codes[0];
  if (!code) return null;
  const product = await tenantDb(user.organisationId).product.findFirst({
    where: { code },
    select: { name: true },
  });
  return product?.name ?? null;
}

/**
 * What is known about the record for the merge. The record must be one the user may see;
 * anything else reads as not available.
 */
export async function mergeContextFor(
  user: RbacUser,
  subject: TemplateSubject,
): Promise<MergeContext> {
  const db = tenantDb(user.organisationId);
  if (subject.type === "contact") {
    const contact = await db.contact.findFirst({
      where: { id: subject.id, account: accountReadFilter(user) },
      select: {
        firstName: true,
        account: {
          select: {
            name: true,
            owner: { select: { name: true } },
            opportunities: {
              where: { stage: { in: [...OPEN_STAGES] } },
              orderBy: { createdAt: "desc" },
              take: 1,
              select: DEAL_FIELDS,
            },
          },
        },
      },
    });
    if (!contact) throw new AppError("NOT_FOUND", "That contact is not available.");
    const deal = contact.account.opportunities[0];
    return {
      contactFirstName: contact.firstName,
      company: contact.account.name,
      ownerName: contact.account.owner.name,
      product: deal ? await productName(user, deal.productCodes) : null,
      dealAmount: deal?.amount ?? null,
      currency: (await getOrganisationLocale(user.organisationId)).currency,
    };
  }
  if (subject.type === "lead") {
    const lead = await db.lead.findFirst({
      where: { AND: [await leadReadFilter(user), { id: subject.id }] },
      select: { company: true, contactName: true, ownerId: true },
    });
    if (!lead) throw new AppError("NOT_FOUND", "That lead isn't available.");
    // A lead holds a plain ownerId; the name comes from the user.
    const owner = lead.ownerId
      ? await db.user.findFirst({ where: { id: lead.ownerId }, select: { name: true } })
      : null;
    return {
      contactFirstName: firstName(lead.contactName),
      company: lead.company,
      ownerName: owner?.name,
    };
  }
  const deal = await db.opportunity.findFirst({
    where: { id: subject.id, ...opportunityReadFilter(user) },
    select: {
      ...DEAL_FIELDS,
      owner: { select: { name: true } },
      account: {
        select: {
          name: true,
          contacts: { orderBy: { influence: "desc" }, take: 1, select: { firstName: true } },
        },
      },
    },
  });
  if (!deal) throw new AppError("NOT_FOUND", "That deal isn't available.");
  return {
    contactFirstName: deal.account.contacts[0]?.firstName,
    company: deal.account.name,
    ownerName: deal.owner.name,
    product: await productName(user, deal.productCodes),
    dealAmount: deal.amount,
    currency: (await getOrganisationLocale(user.organisationId)).currency,
  };
}

/**
 * A template filled in for one record. Fields the record has no value for stay in the text as
 * placeholders and are named in `missing`; the composer holds the send until they are gone.
 */
export async function resolveTemplate(
  user: RbacUser,
  rawId: unknown,
  rawSubject: unknown,
): Promise<ResolvedTemplate> {
  assertCan(user, "engagement.log");
  const id = parseInput(templateIdSchema, rawId);
  const subject = parseInput(templateSubjectSchema, rawSubject);
  const template = await tenantDb(user.organisationId).messageTemplate.findFirst({
    where: { id, active: true },
    select: TEMPLATE_FIELDS,
  });
  if (!template) throw new AppError("NOT_FOUND", "That template is not available.");
  const context = await mergeContextFor(user, subject);
  const body = mergeTemplate(template.body, context);
  const subjectLine = template.subject ? mergeTemplate(template.subject, context) : null;
  const missing = [...new Set([...(subjectLine?.missing ?? []), ...body.missing])];
  return {
    templateId: template.id,
    name: template.name,
    channel: template.channel,
    subject: subjectLine?.text ?? null,
    body: body.text,
    missing: missing.map((key) => ({ key, label: fieldLabel(key) })),
  };
}
