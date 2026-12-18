import "server-only";

// studio module - Content studio's writes: the brand kit, content plans, a plan message saved
// as a template, and what one browser kept brought over. Each: role -> zod -> withAudit.

import { Role, TemplateChannel } from "@prisma/client";

import type { SessionUser } from "@/lib/auth";
import { withAudit } from "@/lib/audit";
import { AppError } from "@/lib/errors";
import { assertCan, assertRole } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";
import { parseInput } from "@/lib/validation";
import { createTemplate } from "@/modules/templates/mutations";
import { toTemplateRow } from "@/modules/templates/queries";
import { blankDraft, copyName, draftInput } from "@/modules/templates/service";
import type { TemplateRow } from "@/modules/templates/types";

import { KIT_EDITORS, PLAN_SELECT, plannerNames, toPlanRow } from "./queries";
import { buildPlan, putAt, readBrandKit, type PlanDraftItem } from "./service";
import {
  BRAND_LIST_MAX,
  brandAddSchema,
  brandKitSchema,
  brandProfileSchema,
  brandRemoveSchema,
  bringOverSchema,
  idSchema,
  planInputSchema,
  planSnapshotSchema,
  type BrandKit,
  type BrandList,
  type BroughtOver,
  type KeptPlan,
  type PlanItemRow,
  type PlanRow,
} from "./types";

const LIST_WORD: Record<BrandList, string> = {
  products: "products",
  good: "campaigns to copy",
  bad: "messages to avoid",
};

/**
 * Changes the kit inside one transaction that holds the organisation's row, so two people
 * adding products at once both keep theirs.
 */
function changeKit(user: SessionUser, change: (kit: BrandKit) => BrandKit): Promise<BrandKit> {
  const db = tenantDb(user.organisationId);
  return withAudit<BrandKit>(
    {
      actor: user,
      entity: "BrandKit",
      entityId: user.organisationId,
      action: "UPDATE",
      after: (kit: BrandKit) => kit,
    },
    () =>
      db.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "Organisation" WHERE "id" = ${user.organisationId} FOR UPDATE`;
        const org = await tx.organisation.findFirst({
          where: { id: user.organisationId },
          select: { brandKit: true },
        });
        const next = brandKitSchema.parse(change(readBrandKit(org?.brandKit)));
        await tx.organisation.update({
          where: { id: user.organisationId },
          data: { brandKit: next },
        });
        return next;
      }),
  );
}

/** Saves the Profile and Colours tabs; the products and examples stay as they are. */
export async function saveBrandProfile(user: SessionUser, raw: unknown): Promise<BrandKit> {
  assertRole(user, KIT_EDITORS);
  const profile = parseInput(brandProfileSchema, raw);
  return changeKit(user, (kit) => ({ ...kit, ...profile }));
}

/** Adds a product or an example (Undo of a removal puts it back at `at`). */
export async function addToBrandKit(user: SessionUser, raw: unknown): Promise<BrandKit> {
  assertRole(user, KIT_EDITORS);
  const add = parseInput(brandAddSchema, raw);
  return changeKit(user, (kit) => {
    const list: readonly { id: string }[] = kit[add.list];
    if (!list.some((x) => x.id === add.item.id) && list.length >= BRAND_LIST_MAX[add.list])
      throw new AppError(
        "VALIDATION",
        `The kit holds up to ${BRAND_LIST_MAX[add.list]} ${LIST_WORD[add.list]}. Remove one first.`,
      );
    switch (add.list) {
      case "products":
        return { ...kit, products: putAt(kit.products, add.item, add.at) };
      case "good":
        return { ...kit, good: putAt(kit.good, add.item, add.at) };
      case "bad":
        return { ...kit, bad: putAt(kit.bad, add.item, add.at) };
    }
  });
}

export async function removeFromBrandKit(user: SessionUser, raw: unknown): Promise<BrandKit> {
  assertRole(user, KIT_EDITORS);
  const { list, id } = parseInput(brandRemoveSchema, raw);
  return changeKit(user, (kit) => {
    switch (list) {
      case "products":
        return { ...kit, products: kit.products.filter((x) => x.id !== id) };
      case "good":
        return { ...kit, good: kit.good.filter((x) => x.id !== id) };
      case "bad":
        return { ...kit, bad: kit.bad.filter((x) => x.id !== id) };
    }
  });
}

// ---------- Content plans ----------

const asDate = (day: string) => new Date(`${day}T00:00:00Z`);

const itemData = (item: Omit<PlanDraftItem, "position">, position: number) => ({
  position,
  sendOn: asDate(item.sendOn),
  channel: item.channel,
  moment: item.moment,
  rationale: item.rationale,
  subject: item.channel === TemplateChannel.EMAIL ? item.subject : "",
  body: item.body,
});

async function asRow(user: SessionUser, id: string): Promise<PlanRow> {
  const plan = await tenantDb(user.organisationId).contentPlan.findFirstOrThrow({
    where: { id },
    select: PLAN_SELECT,
  });
  return toPlanRow(plan, await plannerNames(user.organisationId, [plan.createdById]));
}

/** Saves a plan for the team; its messages are built from the goal, days and channels. */
export async function createPlan(user: SessionUser, raw: unknown): Promise<PlanRow> {
  assertCan(user, "engagement.log");
  const input = parseInput(planInputSchema, raw);
  const items = buildPlan(input);
  const saved = await withAudit<{ id: string }>(
    {
      actor: user,
      entity: "ContentPlan",
      entityId: (p) => p.id,
      action: "CREATE",
      after: { goal: input.goal, startsOn: input.startsOn, days: input.days, items: items.length },
    },
    () =>
      tenantDb(user.organisationId).contentPlan.create({
        data: {
          goal: input.goal,
          startsOn: asDate(input.startsOn),
          days: input.days,
          channels: input.channels,
          createdById: user.id,
          items: { create: items.map((i) => itemData(i, i.position)) },
        },
        select: { id: true },
      }),
  );
  return asRow(user, saved.id);
}

/** The plan, when this user may change or delete it: its maker, a manager or an admin. */
async function ownPlan(user: SessionUser, rawId: unknown) {
  const id = parseInput(idSchema, rawId);
  const plan = await tenantDb(user.organisationId).contentPlan.findFirst({
    where: { id },
    select: PLAN_SELECT,
  });
  if (!plan) throw new AppError("NOT_FOUND", "That plan is no longer there.");
  const manager = user.role === Role.ADMIN || user.role === Role.MANAGER;
  if (!manager && plan.createdById !== user.id)
    throw new AppError(
      "FORBIDDEN",
      "Only the person who made this plan, or a manager, can change it.",
    );
  return plan;
}

/** Plans again over the same plan: new settings, new messages (template links go with them). */
export async function updatePlan(
  user: SessionUser,
  rawId: unknown,
  raw: unknown,
): Promise<PlanRow> {
  assertCan(user, "engagement.log");
  const before = await ownPlan(user, rawId);
  const input = parseInput(planInputSchema, raw);
  const items = buildPlan(input);
  const db = tenantDb(user.organisationId);
  await withAudit(
    {
      actor: user,
      entity: "ContentPlan",
      entityId: before.id,
      action: "UPDATE",
      before: { goal: before.goal, days: before.days, items: before.items.length },
      after: { goal: input.goal, startsOn: input.startsOn, days: input.days, items: items.length },
    },
    () =>
      db.$transaction(async (tx) => {
        await tx.contentPlanItem.deleteMany({ where: { planId: before.id } });
        await tx.contentPlan.update({
          where: { id: before.id },
          data: {
            goal: input.goal,
            startsOn: asDate(input.startsOn),
            days: input.days,
            channels: input.channels,
            items: { create: items.map((i) => itemData(i, i.position)) },
          },
        });
      }),
  );
  return asRow(user, before.id);
}

/** Deletes a plan; returns it as it was, for Undo. */
export async function deletePlan(user: SessionUser, rawId: unknown): Promise<PlanRow> {
  assertCan(user, "engagement.log");
  const plan = await ownPlan(user, rawId);
  const row = toPlanRow(plan, await plannerNames(user.organisationId, [plan.createdById]));
  await withAudit(
    {
      actor: user,
      entity: "ContentPlan",
      entityId: plan.id,
      action: "DELETE",
      before: { goal: plan.goal, items: plan.items.length },
    },
    () => tenantDb(user.organisationId).contentPlan.delete({ where: { id: plan.id } }),
  );
  return row;
}

/** Undo of a delete: the plan back with the same ids, its template links where they still exist. */
export async function restorePlan(user: SessionUser, raw: unknown): Promise<PlanRow> {
  assertCan(user, "engagement.log");
  const plan = parseInput(planSnapshotSchema, raw);
  const db = tenantDb(user.organisationId);
  if (await db.contentPlan.findFirst({ where: { id: plan.id }, select: { id: true } }))
    return asRow(user, plan.id);
  const linked = plan.items.map((i) => i.templateId).filter((id): id is string => !!id);
  const still = new Set(
    (
      await db.messageTemplate.findMany({ where: { id: { in: linked } }, select: { id: true } })
    ).map((t) => t.id),
  );
  await withAudit(
    {
      actor: user,
      entity: "ContentPlan",
      entityId: plan.id,
      action: "CREATE",
      after: { goal: plan.goal, items: plan.items.length, restored: true },
    },
    () =>
      db.contentPlan.create({
        data: {
          id: plan.id,
          goal: plan.goal,
          startsOn: asDate(plan.startsOn),
          days: plan.days,
          channels: plan.channels,
          createdById: user.id,
          items: {
            create: plan.items.map((i, n) => ({
              ...itemData(i, n),
              id: i.id,
              templateId: i.templateId && still.has(i.templateId) ? i.templateId : null,
            })),
          },
        },
        select: { id: true },
      }),
  );
  return asRow(user, plan.id);
}

/** A name for a template made from a plan message, free on its channel. */
async function freeTemplateName(
  user: SessionUser,
  channel: TemplateChannel,
  wanted: string,
): Promise<string> {
  const name = wanted.trim().slice(0, 80).trim();
  const taken = (
    await tenantDb(user.organisationId).messageTemplate.findMany({
      where: { channel },
      select: { name: true },
    })
  ).map((t) => t.name);
  return taken.some((t) => t.toLowerCase() === name.toLowerCase()) ? copyName(name, taken) : name;
}

/** Saves one plan message as a template of its channel, and links the two. */
export async function savePlanItemAsTemplate(
  user: SessionUser,
  rawItemId: unknown,
): Promise<{ item: PlanItemRow; template: TemplateRow }> {
  assertRole(user, KIT_EDITORS);
  const id = parseInput(idSchema, rawItemId);
  const db = tenantDb(user.organisationId);
  const item = await db.contentPlanItem.findFirst({
    where: { id },
    select: {
      id: true,
      channel: true,
      moment: true,
      subject: true,
      body: true,
      templateId: true,
      plan: { select: { goal: true } },
    },
  });
  if (!item) throw new AppError("NOT_FOUND", "That message is no longer in the plan.");
  const name = await freeTemplateName(user, item.channel, `${item.moment}: ${item.plan.goal}`);
  const saved = await createTemplate(
    user,
    draftInput(
      blankDraft(item.channel, {
        name,
        subject: item.channel === TemplateChannel.EMAIL ? item.subject || name : "",
        body: item.body,
      }),
    ),
  );
  await withAudit(
    {
      actor: user,
      entity: "ContentPlanItem",
      entityId: item.id,
      action: "UPDATE",
      before: { templateId: item.templateId },
      after: { templateId: saved.id },
    },
    () => db.contentPlanItem.update({ where: { id: item.id }, data: { templateId: saved.id } }),
  );
  const row = await db.contentPlanItem.findFirstOrThrow({
    where: { id: item.id },
    select: PLAN_SELECT.items.select,
  });
  return {
    item: { ...row, sendOn: row.sendOn.toISOString().slice(0, 10) },
    template: toTemplateRow(saved),
  };
}

// ---------- What one browser kept ----------

/** The browser's kit added to the saved one: blanks filled, new products and examples added. */
function withKept(saved: BrandKit, kept: BrandKit, wasSaved: boolean): BrandKit {
  if (!wasSaved) return kept;
  const merge = <T extends { id: string }>(mine: readonly T[], theirs: readonly T[], max: number) =>
    [...mine, ...theirs.filter((t) => !mine.some((m) => m.id === t.id))].slice(0, max);
  return {
    ...saved,
    tagline: saved.tagline || kept.tagline,
    value: saved.value || kept.value,
    tones: saved.tones.length ? saved.tones : kept.tones,
    avoidWords: [...new Set([...saved.avoidWords, ...kept.avoidWords])].slice(0, 50),
    customers: saved.customers || kept.customers,
    headingFont: saved.headingFont || kept.headingFont,
    bodyFont: saved.bodyFont || kept.bodyFont,
    products: merge(saved.products, kept.products, BRAND_LIST_MAX.products),
    good: merge(saved.good, kept.good, BRAND_LIST_MAX.good),
    bad: merge(saved.bad, kept.bad, BRAND_LIST_MAX.bad),
  };
}

async function keptPlan(user: SessionUser, plan: KeptPlan): Promise<void> {
  await withAudit(
    {
      actor: user,
      entity: "ContentPlan",
      entityId: (p: { id: string }) => p.id,
      action: "CREATE",
      after: { goal: plan.goal, items: plan.items.length, broughtOver: true },
    },
    () =>
      tenantDb(user.organisationId).contentPlan.create({
        data: {
          goal: plan.goal,
          startsOn: asDate(plan.startsOn),
          days: plan.days,
          channels: plan.channels,
          createdById: user.id,
          items: { create: plan.items.map((i, n) => itemData(i, n)) },
        },
        select: { id: true },
      }),
  );
}

/**
 * Saves what the old studio kept in one browser: its plans for anyone; its kit and templates
 * only for those who may change them (the rest are counted as skipped). Templates keep their
 * names unless the name is taken on the channel; one that no longer passes the checks is skipped.
 */
export async function bringOver(user: SessionUser, raw: unknown): Promise<BroughtOver> {
  assertCan(user, "engagement.log");
  const kept = parseInput(bringOverSchema, raw);
  const editor = KIT_EDITORS.includes(user.role);
  let skipped = 0;

  let kit = false;
  if (kept.kit && editor) {
    const org = await tenantDb(user.organisationId).organisation.findFirst({
      where: { id: user.organisationId },
      select: { brandKit: true },
    });
    const wasSaved = org?.brandKit != null;
    await changeKit(user, (saved) => withKept(saved, kept.kit!, wasSaved));
    kit = true;
  } else if (kept.kit) skipped += 1;

  for (const plan of kept.plans) await keptPlan(user, plan);

  let templates = 0;
  if (editor) {
    for (const input of kept.templates) {
      const channel = input.channel as TemplateChannel;
      if (!Object.values(TemplateChannel).includes(channel)) {
        skipped += 1;
        continue;
      }
      try {
        const name = await freeTemplateName(user, channel, input.name ?? "");
        await createTemplate(user, { ...input, name });
        templates += 1;
      } catch (err) {
        if (!(err instanceof AppError) || err.code !== "VALIDATION") throw err;
        skipped += 1;
      }
    }
  } else skipped += kept.templates.length;

  return { kit, plans: kept.plans.length, templates, skipped };
}
