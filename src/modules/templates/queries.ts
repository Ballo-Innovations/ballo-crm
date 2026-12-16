// templates module - reads (E14-04). Every read goes through tenantDb for one organisation.

import "server-only";

import { Prisma, Role } from "@prisma/client";

import { getOrganisationLocale } from "@/lib/organisation";
import { tenantDb } from "@/lib/tenant-db";
import { AppError } from "@/lib/errors";
import { accountReadFilter, assertCan, opportunityReadFilter, type RbacUser } from "@/lib/rbac";
import { parseInput } from "@/lib/validation";
import { ROLE_LABEL } from "@/modules/cims/types";
import { leadReadFilter } from "@/modules/pipeline/queries";
import { OPEN_STAGE_FILTER } from "@/modules/pipeline/types";

import { fieldLabel, mergeTemplate, templatesFor, usageOf, type MergeContext } from "./service";
import {
  composerQuerySchema,
  readDesign,
  templateIdSchema,
  templateSubjectSchema,
  type LibraryTemplate,
  type PreviewPerson,
  type ResolvedTemplate,
  type TemplateRow,
  type TemplateSubject,
} from "./types";

/** Who may add, change, switch off and delete templates. */
/** Who may add and change templates. Marketing writes them too; with approval on, theirs wait. */
export const TEMPLATE_MANAGERS: readonly Role[] = [Role.ADMIN, Role.MANAGER, Role.MARKETING];

export const TEMPLATE_FIELDS = {
  id: true,
  name: true,
  channel: true,
  subject: true,
  body: true,
  stageKey: true,
  active: true,
  updatedAt: true,
  purpose: true,
  language: true,
  design: true,
  approval: true,
  waName: true,
  waCategory: true,
  waHeader: true,
  waFooter: true,
  waButtons: true,
  waStatus: true,
  waReason: true,
  waSubmittedAt: true,
} as const;

export type SavedTemplate = Prisma.MessageTemplateGetPayload<{ select: typeof TEMPLATE_FIELDS }>;

export function toTemplateRow(t: SavedTemplate): TemplateRow {
  return {
    ...t,
    stageKey: t.stageKey as TemplateRow["stageKey"],
    updatedAt: t.updatedAt.toISOString(),
    waSubmittedAt: t.waSubmittedAt?.toISOString() ?? null,
    design: readDesign(t.design),
    waButtons: Array.isArray(t.waButtons) ? (t.waButtons as TemplateRow["waButtons"]) : null,
  };
}

/** Who approves templates when the organisation asks for approval. */
export const TEMPLATE_APPROVERS: readonly Role[] = [Role.ADMIN, Role.MANAGER];

/**
 * Every template, switched off ones too, with how often campaigns used it and got a reply.
 * Anyone who sends messages may look; TEMPLATE_MANAGERS may change them.
 */
export async function listTemplates(user: RbacUser): Promise<TemplateRow[]> {
  assertCan(user, "engagement.log");
  const db = tenantDb(user.organisationId);
  const rows = await db.messageTemplate.findMany({
    select: TEMPLATE_FIELDS,
    orderBy: [{ channel: "asc" }, { name: "asc" }],
  });
  const used = await db.campaign.findMany({
    where: { templateId: { in: rows.map((r) => r.id) } },
    select: { templateId: true, sends: { select: { status: true, repliedAt: true } } },
  });
  const stats = new Map<string, { sent: number; replied: number }>();
  for (const c of used) {
    if (!c.templateId) continue;
    const s = stats.get(c.templateId) ?? { sent: 0, replied: 0 };
    s.sent += c.sends.filter((x) => x.status === "SENT" || x.status === "DELIVERED").length;
    s.replied += c.sends.filter((x) => x.repliedAt).length;
    stats.set(c.templateId, s);
  }
  return rows.map((r) => ({
    ...toTemplateRow(r),
    stats: stats.get(r.id) ?? { sent: 0, replied: 0 },
  }));
}

/**
 * The library as the Templates page shows it: every template with its reply rate, the sequences
 * and campaigns that send it, who wrote it and who changed it last.
 */
export async function listTemplateLibrary(user: RbacUser): Promise<LibraryTemplate[]> {
  const rows = await listTemplates(user);
  if (!rows.length) return [];
  const db = tenantDb(user.organisationId);
  const ids = rows.map((r) => r.id);
  const hasVariants = { variants: { not: Prisma.DbNull } };
  const [steps, campaigns, writers, changes] = await Promise.all([
    db.sequenceStep.findMany({
      where: { OR: [{ templateId: { in: ids } }, hasVariants] },
      select: {
        order: true,
        templateId: true,
        variants: true,
        sequence: { select: { id: true, name: true } },
      },
    }),
    db.campaign.findMany({
      where: { OR: [{ templateId: { in: ids } }, hasVariants] },
      select: {
        id: true,
        name: true,
        templateId: true,
        variants: true,
        sentAt: true,
        createdAt: true,
      },
    }),
    db.messageTemplate.findMany({
      where: { id: { in: ids } },
      select: { id: true, createdById: true },
    }),
    db.auditLog.findMany({
      where: { entity: "MessageTemplate", entityId: { in: ids }, actorId: { not: null } },
      orderBy: { at: "desc" },
      distinct: ["entityId"],
      select: { entityId: true, actorId: true },
    }),
  ]);
  const people = [
    ...new Set([...writers.map((w) => w.createdById), ...changes.map((c) => c.actorId)]),
  ].filter((id): id is string => !!id);
  const members = people.length
    ? await db.membership.findMany({
        where: { userId: { in: people } },
        select: { userId: true, role: true, user: { select: { name: true } } },
      })
    : [];
  const member = new Map(members.map((m) => [m.userId, m]));
  const writerOf = new Map(writers.map((w) => [w.id, w.createdById]));
  const changedBy = new Map(changes.map((c) => [c.entityId, c.actorId]));
  const used = usageOf(steps, campaigns);
  return rows.map((r) => {
    const w = member.get(writerOf.get(r.id) ?? "");
    const c = member.get(changedBy.get(r.id) ?? "");
    return {
      ...r,
      stats: r.stats ?? { sent: 0, replied: 0 },
      used: used.get(r.id) ?? [],
      writer: w ? { name: w.user.name, role: ROLE_LABEL[w.role] } : null,
      changedBy: c?.user.name ?? w?.user.name ?? null,
    };
  });
}

/** The templates a composer offers for a channel and, when the record has one, its stage. */
export async function listComposerTemplates(user: RbacUser, raw: unknown): Promise<TemplateRow[]> {
  assertCan(user, "engagement.log");
  const want = parseInput(composerQuerySchema, raw);
  const rows = await tenantDb(user.organisationId).messageTemplate.findMany({
    where: { active: true, channel: want.channel, approval: "APPROVED" },
    select: TEMPLATE_FIELDS,
  });
  return templatesFor(rows, want).map(toTemplateRow);
}

const firstName = (name: string | null | undefined) => name?.trim().split(/\s+/)[0] ?? null;

/** The newest open deal's product and amount speak for a contact's account. */
const DEAL_FIELDS = { name: true, productCodes: true, amount: true } as const;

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
  return { ...(await recordContext(user, subject)), senderName: await senderNameOf(user) };
}

/** {{sender_name}} is the person writing: the signed-in user. */
async function senderNameOf(user: RbacUser): Promise<string | null> {
  if ("name" in user && typeof user.name === "string") return user.name;
  const me = await tenantDb(user.organisationId).user.findFirst({
    where: { id: user.id },
    select: { name: true },
  });
  return me?.name ?? null;
}

async function recordContext(user: RbacUser, subject: TemplateSubject): Promise<MergeContext> {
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
              where: { stage: OPEN_STAGE_FILTER },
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
      dealName: deal?.name ?? null,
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
    dealName: deal.name,
    currency: (await getOrganisationLocale(user.organisationId)).currency,
  };
}

const PREVIEW_PEOPLE = 3;

/**
 * Who the Templates page can fill a template in for ("Preview as"): the newest open deal, lead
 * and contact the user may see, each with what a template would merge for them. An organisation
 * with none yet gets one example, so the preview still reads like a message.
 */
export async function previewPeople(user: RbacUser): Promise<PreviewPerson[]> {
  assertCan(user, "engagement.log");
  const db = tenantDb(user.organisationId);
  const [deal, lead, contact] = await Promise.all([
    db.opportunity.findFirst({
      where: { stage: OPEN_STAGE_FILTER, ...opportunityReadFilter(user) },
      orderBy: { updatedAt: "desc" },
      select: {
        id: true,
        stage: true,
        account: {
          select: {
            name: true,
            contacts: {
              orderBy: { influence: "desc" },
              take: 1,
              select: { firstName: true, lastName: true, phone: true, email: true },
            },
          },
        },
      },
    }),
    db.lead.findFirst({
      where: await leadReadFilter(user),
      orderBy: { createdAt: "desc" },
      select: { id: true, contactName: true, company: true, phone: true, email: true },
    }),
    db.contact.findFirst({
      where: { account: accountReadFilter(user) },
      orderBy: [{ influence: "desc" }, { id: "asc" }],
      select: {
        id: true,
        firstName: true,
        lastName: true,
        phone: true,
        email: true,
        account: { select: { name: true } },
      },
    }),
  ]);
  const out: PreviewPerson[] = [];
  const name = (first: string, last: string | null) => [first, last].filter(Boolean).join(" ");
  if (deal) {
    const c = deal.account.contacts[0];
    out.push({
      key: `opportunity:${deal.id}`,
      kind: "opportunity",
      name: c ? name(c.firstName, c.lastName) : deal.account.name,
      company: deal.account.name,
      stageKey: deal.stage,
      phone: c?.phone ?? null,
      email: c?.email ?? null,
      values: await mergeContextFor(user, { type: "opportunity", id: deal.id }),
    });
  }
  if (lead) {
    out.push({
      key: `lead:${lead.id}`,
      kind: "lead",
      name: lead.contactName,
      company: lead.company,
      stageKey: null,
      phone: lead.phone,
      email: lead.email,
      values: await mergeContextFor(user, { type: "lead", id: lead.id }),
    });
  }
  if (contact) {
    out.push({
      key: `contact:${contact.id}`,
      kind: "contact",
      name: name(contact.firstName, contact.lastName),
      company: contact.account.name,
      stageKey: null,
      phone: contact.phone,
      email: contact.email,
      values: await mergeContextFor(user, { type: "contact", id: contact.id }),
    });
  }
  if (out.length) return out.slice(0, PREVIEW_PEOPLE);
  return [
    {
      key: "example",
      kind: "example",
      name: "Chipo Banda",
      company: null,
      stageKey: null,
      phone: "+260 97 000 0201",
      email: "chipo.banda@example.com",
      values: { contactFirstName: "Chipo", senderName: await senderNameOf(user) },
    },
  ];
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
