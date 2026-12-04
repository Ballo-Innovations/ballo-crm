import "server-only";

import { Role } from "@prisma/client";

import {
  accountReadFilter,
  assertCan,
  assertRole,
  can,
  opportunityReadFilter,
  type RbacUser,
} from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";

import {
  DEFAULT_HANDOVER_STEPS,
  daysBetween,
  isOverdue,
  medianDaysToLive,
  readSteps,
} from "./service";
import type { AccountHandovers, HandoverTemplateView, MyHandoverStep } from "./types";

/**
 * The account's handovers (E19-04), newest win first: progress, days since the win, the steps
 * with their owners and due dates, and what the deal brings with it (its discovery answers,
 * files and contract). Null when the account is not visible.
 */
export async function getAccountHandovers(
  user: RbacUser,
  accountId: string,
  now: Date = new Date(),
): Promise<AccountHandovers | null> {
  assertCan(user, "records.view");
  const db = tenantDb(user.organisationId);
  const account = await db.account.findFirst({
    where: { AND: [accountReadFilter(user), { id: accountId }] },
    select: { id: true, lifecycle: true },
  });
  if (!account) return null;
  const [handovers, members, contacts] = await Promise.all([
    db.handover.findMany({
      where: { accountId },
      orderBy: { wonAt: "desc" },
      select: {
        id: true,
        status: true,
        wonAt: true,
        liveAt: true,
        welcomeSentAt: true,
        deliveryOwnerId: true,
        opportunity: {
          select: {
            id: true,
            name: true,
            discoveryAnswers: {
              select: { question: true, answer: true },
              orderBy: { answeredAt: "asc" },
            },
            _count: { select: { attachments: true } },
            contracts: {
              select: { id: true, title: true, status: true },
              orderBy: { updatedAt: "desc" },
              take: 1,
            },
          },
        },
        items: {
          orderBy: { position: "asc" },
          select: {
            id: true,
            position: true,
            label: true,
            done: true,
            doneAt: true,
            dueAt: true,
            ownerId: true,
          },
        },
      },
    }),
    db.membership.findMany({
      where: { active: true },
      select: { user: { select: { id: true, name: true } } },
    }),
    db.contact.findMany({
      where: { accountId, phone: { not: null } },
      select: { id: true, firstName: true, lastName: true },
      orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
    }),
  ]);
  const people = members.map((m) => m.user).sort((a, b) => a.name.localeCompare(b.name));
  const name = new Map(people.map((p) => [p.id, p.name]));
  return {
    lifecycle: account.lifecycle,
    canEdit: can(user, "records.edit"),
    people,
    contacts: contacts.map((c) => ({ id: c.id, name: `${c.firstName} ${c.lastName}`.trim() })),
    handovers: handovers.map((h) => ({
      id: h.id,
      dealId: h.opportunity.id,
      dealName: h.opportunity.name,
      status: h.status,
      wonAt: h.wonAt.toISOString(),
      liveAt: h.liveAt?.toISOString() ?? null,
      daysSinceWin: daysBetween(h.wonAt, h.liveAt ?? now),
      deliveryOwnerId: h.deliveryOwnerId,
      deliveryOwnerName: h.deliveryOwnerId ? (name.get(h.deliveryOwnerId) ?? null) : null,
      welcomeSentAt: h.welcomeSentAt?.toISOString() ?? null,
      progress: { done: h.items.filter((i) => i.done).length, total: h.items.length },
      items: h.items.map((i) => ({
        ...i,
        doneAt: i.doneAt?.toISOString() ?? null,
        dueAt: i.dueAt?.toISOString() ?? null,
        overdue: isOverdue(i, now),
        ownerName: i.ownerId ? (name.get(i.ownerId) ?? null) : null,
      })),
      requirements: h.opportunity.discoveryAnswers.filter((a) => a.answer.trim()),
      files: h.opportunity._count.attachments,
      contract: h.opportunity.contracts[0] ?? null,
    })),
  };
}

/** My tasks (E19-04): the handover steps I own that are not done, overdue first, then by date. */
export async function myHandoverSteps(
  user: RbacUser,
  now: Date = new Date(),
): Promise<MyHandoverStep[]> {
  assertCan(user, "records.view");
  const db = tenantDb(user.organisationId);
  const items = await db.handoverItem.findMany({
    where: { ownerId: user.id, done: false, handover: { account: accountReadFilter(user) } },
    orderBy: [{ dueAt: "asc" }, { position: "asc" }],
    take: 50,
    select: {
      id: true,
      label: true,
      dueAt: true,
      done: true,
      handover: {
        select: {
          account: { select: { id: true, name: true } },
          opportunity: { select: { name: true } },
        },
      },
    },
  });
  return items.map((i) => ({
    id: i.id,
    label: i.label,
    dueAt: i.dueAt?.toISOString() ?? null,
    overdue: isOverdue(i, now),
    accountId: i.handover.account.id,
    accountName: i.handover.account.name,
    dealName: i.handover.opportunity.name,
  }));
}

/** Sales dashboard (E19-04): median days from won to live over the deals the user may see. */
export async function wonToLive(
  user: RbacUser,
): Promise<{ medianDays: number | null; live: number; open: number }> {
  assertCan(user, "records.view");
  const db = tenantDb(user.organisationId);
  const rows = await db.handover.findMany({
    where: { opportunity: opportunityReadFilter(user) },
    select: { wonAt: true, liveAt: true },
  });
  return {
    medianDays: medianDaysToLive(rows),
    live: rows.filter((r) => r.liveAt).length,
    open: rows.filter((r) => !r.liveAt).length,
  };
}

/** Settings (admins): the default checklist and each product's own. */
export async function listHandoverTemplates(user: RbacUser): Promise<{
  templates: HandoverTemplateView[];
  products: { code: string; name: string }[];
}> {
  assertRole(user, [Role.ADMIN]);
  const db = tenantDb(user.organisationId);
  const [saved, products] = await Promise.all([
    db.handoverTemplate.findMany({ select: { productCode: true, steps: true } }),
    db.product.findMany({ select: { code: true, name: true }, orderBy: { name: "asc" } }),
  ]);
  const name = new Map(products.map((p) => [p.code, p.name]));
  const def = saved.find((t) => t.productCode === null);
  return {
    products,
    templates: [
      {
        productCode: null,
        productName: "Default (any product)",
        steps: def ? readSteps(def.steps) : [...DEFAULT_HANDOVER_STEPS],
        saved: Boolean(def),
      },
      ...saved
        .filter((t) => t.productCode !== null)
        .map((t) => ({
          productCode: t.productCode,
          productName: name.get(t.productCode!) ?? t.productCode!,
          steps: readSteps(t.steps),
          saved: true,
        }))
        .sort((a, b) => a.productName.localeCompare(b.productName)),
    ],
  };
}
