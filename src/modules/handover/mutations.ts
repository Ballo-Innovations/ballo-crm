import "server-only";

import { Prisma, Role, type Lifecycle } from "@prisma/client";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { accountReadFilter, assertCan, assertRole } from "@/lib/rbac";
import { tenantDb, type TenantClient } from "@/lib/tenant-db";
import { parseInput } from "@/lib/validation";
import { refreshInsights, rollUpAccountHealth } from "@/modules/intelligence/mutations";
import { smsContact } from "@/modules/integrations/mutations";

import { lifecycleOnLive, lifecycleOnWin, planItems, statusOf, stepsForDeal } from "./service";
import { stepUpdateSchema, templateInputSchema } from "./types";

/** Moves the account's lifecycle (audited) and stores its new health (E2-06). */
async function moveLifecycle(
  db: TenantClient,
  actor: SessionUser | null,
  accountId: string,
  from: Lifecycle,
  to: Lifecycle | null,
) {
  if (!to || to === from) return;
  await withAudit(
    {
      actor,
      organisationId: db.organisationId,
      entity: "Account",
      entityId: accountId,
      action: "UPDATE",
      before: { lifecycle: from },
      after: { lifecycle: to },
    },
    () => db.account.update({ where: { id: accountId }, data: { lifecycle: to } }),
  );
  await rollUpAccountHealth(db, { accountIds: [accountId] });
}

const unique = (err: unknown) =>
  err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";

/**
 * E19-04: a won deal gets its handover, once: steps from the checklist for its products, owned
 * by the deal's owner until a delivery owner is named, and the account moves to Onboarding by
 * the lifecycle rules. A second win of the same deal (lost, then won again) makes no second one.
 * Returns the new handover's id, or null when there already was one.
 */
export async function startHandover(
  db: TenantClient,
  dealId: string,
  actor: SessionUser | null,
  now: Date = new Date(),
): Promise<string | null> {
  if (await db.handover.findUnique({ where: { opportunityId: dealId }, select: { id: true } })) {
    return null;
  }
  const deal = await db.opportunity.findUnique({
    where: { id: dealId },
    select: {
      ownerId: true,
      productCodes: true,
      wonAt: true,
      account: { select: { id: true, lifecycle: true } },
    },
  });
  if (!deal) return null;
  const templates = await db.handoverTemplate.findMany({
    select: { productCode: true, steps: true },
  });
  const wonAt = deal.wonAt ?? now;
  let id: string;
  try {
    id = await withAudit(
      {
        actor,
        organisationId: db.organisationId,
        entity: "Handover",
        entityId: (h: string) => h,
        action: "CREATE",
        after: { opportunityId: dealId },
      },
      async () =>
        (
          await db.handover.create({
            data: {
              opportunityId: dealId,
              accountId: deal.account.id,
              deliveryOwnerId: deal.ownerId,
              wonAt,
              items: {
                create: planItems(stepsForDeal(templates, deal.productCodes), wonAt, deal.ownerId),
              },
            },
            select: { id: true },
          })
        ).id,
    );
  } catch (err) {
    if (unique(err)) return null; // made by a call running at the same time
    throw err;
  }
  await moveLifecycle(
    db,
    actor,
    deal.account.id,
    deal.account.lifecycle,
    lifecycleOnWin(deal.account.lifecycle),
  );
  return id;
}

const ITEM = {
  id: true,
  done: true,
  ownerId: true,
  dueAt: true,
  handover: {
    select: {
      id: true,
      accountId: true,
      liveAt: true,
      status: true,
      account: { select: { lifecycle: true } },
    },
  },
} as const;

async function editableItem(user: SessionUser, itemId: string) {
  assertCan(user, "records.edit");
  const db = tenantDb(user.organisationId);
  const item = await db.handoverItem.findUnique({ where: { id: itemId }, select: ITEM });
  if (
    !item ||
    !(await db.account.findFirst({
      where: { AND: [accountReadFilter(user), { id: item.handover.accountId }] },
      select: { id: true },
    }))
  ) {
    throw new AppError("NOT_FOUND", "That step isn't available.");
  }
  return item;
}

/**
 * Ticks a step done or not. The handover's status follows its steps; when the last one is done
 * it goes live and the account moves from Onboarding to Active. Audited.
 */
export async function setStepDone(
  user: SessionUser,
  itemId: string,
  done: boolean,
  now: Date = new Date(),
) {
  const before = await editableItem(user, itemId);
  const db = tenantDb(user.organisationId);
  if (before.done === done) return { status: before.handover.status };
  await withAudit(
    {
      actor: user,
      entity: "HandoverItem",
      entityId: itemId,
      action: "UPDATE",
      before: { done: before.done },
      after: { done },
    },
    () =>
      db.handoverItem.update({ where: { id: itemId }, data: { done, doneAt: done ? now : null } }),
  );
  const items = await db.handoverItem.findMany({
    where: { handoverId: before.handover.id },
    select: { done: true },
  });
  const status = statusOf(items);
  const h = before.handover;
  if (status !== h.status) {
    const liveAt = status === "DONE" ? now : null;
    await withAudit(
      {
        actor: user,
        entity: "Handover",
        entityId: h.id,
        action: "UPDATE",
        before: { status: h.status, liveAt: h.liveAt },
        after: { status, liveAt },
      },
      () => db.handover.update({ where: { id: h.id }, data: { status, liveAt } }),
    );
    if (status === "DONE") {
      await moveLifecycle(
        db,
        user,
        h.accountId,
        h.account.lifecycle,
        lifecycleOnLive(h.account.lifecycle),
      );
    }
  }
  await refreshInsights(db, now).catch(() => undefined);
  return { status };
}

/** Changes a step's owner or due date. Audited. */
export async function updateStep(user: SessionUser, itemId: string, raw: unknown) {
  const before = await editableItem(user, itemId);
  const db = tenantDb(user.organisationId);
  const data = parseInput(stepUpdateSchema, raw);
  if (data.ownerId && !(await activeMember(db, data.ownerId))) {
    throw new AppError("VALIDATION", "Pick someone from the list.", {
      ownerId: "Pick someone from the list.",
    });
  }
  await withAudit(
    {
      actor: user,
      entity: "HandoverItem",
      entityId: itemId,
      action: "UPDATE",
      before: { ownerId: before.ownerId, dueAt: before.dueAt },
      after: data,
    },
    () => db.handoverItem.update({ where: { id: itemId }, data }),
  );
  await refreshInsights(db).catch(() => undefined);
}

async function activeMember(db: TenantClient, userId: string) {
  return db.membership.findFirst({ where: { userId, active: true }, select: { userId: true } });
}

async function editableHandover(user: SessionUser, handoverId: string) {
  assertCan(user, "records.edit");
  const db = tenantDb(user.organisationId);
  const h = await db.handover.findUnique({
    where: { id: handoverId },
    select: { id: true, accountId: true, deliveryOwnerId: true, welcomeSentAt: true },
  });
  if (
    !h ||
    !(await db.account.findFirst({
      where: { AND: [accountReadFilter(user), { id: h.accountId }] },
      select: { id: true },
    }))
  ) {
    throw new AppError("NOT_FOUND", "That handover isn't available.");
  }
  return h;
}

/** Names the delivery owner; steps the old one held (or nobody held) move to them. Audited. */
export async function setDeliveryOwner(user: SessionUser, handoverId: string, ownerId: string) {
  const before = await editableHandover(user, handoverId);
  const db = tenantDb(user.organisationId);
  if (!(await activeMember(db, ownerId))) {
    throw new AppError("VALIDATION", "Pick someone from the list.", {
      deliveryOwnerId: "Pick someone from the list.",
    });
  }
  await withAudit(
    {
      actor: user,
      entity: "Handover",
      entityId: handoverId,
      action: "UPDATE",
      before: { deliveryOwnerId: before.deliveryOwnerId },
      after: { deliveryOwnerId: ownerId },
    },
    () =>
      db.$transaction(async (tx) => {
        await tx.handover.update({ where: { id: handoverId }, data: { deliveryOwnerId: ownerId } });
        await tx.handoverItem.updateMany({
          where: {
            handoverId,
            done: false,
            OR: [
              { ownerId: null },
              ...(before.deliveryOwnerId ? [{ ownerId: before.deliveryOwnerId }] : []),
            ],
          },
          data: { ownerId },
        });
      }),
  );
}

/**
 * Texts the customer a welcome (a template filled in by the composer) from the handover, and
 * notes when it went. The SMS itself is logged on the timeline like any other.
 */
export async function sendHandoverWelcome(
  user: SessionUser,
  handoverId: string,
  contactId: string,
  message: string,
  now: Date = new Date(),
) {
  const h = await editableHandover(user, handoverId);
  const db = tenantDb(user.organisationId);
  if (
    !(await db.contact.findFirst({
      where: { id: contactId, accountId: h.accountId },
      select: { id: true },
    }))
  ) {
    throw new AppError("VALIDATION", "Pick someone at this account.", {
      contactId: "Pick someone at this account.",
    });
  }
  const sent = await smsContact(user, contactId, { message });
  await withAudit(
    {
      actor: user,
      entity: "Handover",
      entityId: handoverId,
      action: "UPDATE",
      before: { welcomeSentAt: h.welcomeSentAt },
      after: { welcomeSentAt: now },
    },
    () => db.handover.update({ where: { id: handoverId }, data: { welcomeSentAt: now } }),
  );
  return sent;
}

/**
 * Settings (admins): the checklist for one product, or (no product) the default. No steps
 * removes it, so the product falls back to the default. Audited.
 */
export async function saveHandoverTemplate(user: SessionUser, raw: unknown) {
  assertRole(user, [Role.ADMIN]);
  const db = tenantDb(user.organisationId);
  const { productCode, steps } = parseInput(templateInputSchema, raw);
  if (
    productCode &&
    !(await db.product.findFirst({ where: { code: productCode }, select: { code: true } }))
  ) {
    throw new AppError("VALIDATION", "Pick a product from the list.", {
      productCode: "Pick a product from the list.",
    });
  }
  const before = await db.handoverTemplate.findFirst({
    where: { productCode },
    select: { id: true, steps: true },
  });
  if (!steps.length) {
    if (!before) return null;
    await withAudit(
      { actor: user, entity: "HandoverTemplate", entityId: before.id, action: "DELETE", before },
      () => db.handoverTemplate.delete({ where: { id: before.id } }),
    );
    return null;
  }
  return withAudit(
    {
      actor: user,
      entity: "HandoverTemplate",
      entityId: (t: { id: string }) => t.id,
      action: before ? "UPDATE" : "CREATE",
      before: before ?? undefined,
      after: (t: { id: string; steps: unknown }) => t,
    },
    () =>
      before
        ? db.handoverTemplate.update({
            where: { id: before.id },
            data: { steps },
            select: { id: true, productCode: true, steps: true },
          })
        : db.handoverTemplate.create({
            data: { productCode, steps },
            select: { id: true, productCode: true, steps: true },
          }),
  );
}
