import "server-only";

// studio module - what Content studio reads: the brand kit and the team's content plans.

import { Role, type Prisma } from "@prisma/client";

import type { SessionUser } from "@/lib/auth";
import { assertCan } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";

import { brandForDraft, readBrandKit, type BrandForDraft } from "./service";
import type { PlanRow, StudioData, StudioViewer } from "./types";

/**
 * Admins, managers and marketing change the kit and save plan messages as templates: the same
 * people who write templates (templates/queries.ts TEMPLATE_MANAGERS). Listed here rather than
 * imported, so loading the campaign drafts, which read the kit, never waits on Templates.
 */
export const KIT_EDITORS: readonly Role[] = [Role.ADMIN, Role.MANAGER, Role.MARKETING];

export const PLAN_SELECT = {
  id: true,
  goal: true,
  startsOn: true,
  days: true,
  channels: true,
  createdById: true,
  createdAt: true,
  items: {
    orderBy: { position: "asc" },
    select: {
      id: true,
      position: true,
      sendOn: true,
      channel: true,
      moment: true,
      rationale: true,
      subject: true,
      body: true,
      template: { select: { id: true, name: true } },
    },
  },
} satisfies Prisma.ContentPlanSelect;

export type PlanRecord = Prisma.ContentPlanGetPayload<{ select: typeof PLAN_SELECT }>;

const day = (d: Date) => d.toISOString().slice(0, 10);

export function toPlanRow(p: PlanRecord, names: ReadonlyMap<string, string>): PlanRow {
  return {
    id: p.id,
    goal: p.goal,
    startsOn: day(p.startsOn),
    days: p.days,
    channels: p.channels,
    createdById: p.createdById,
    createdBy: p.createdById ? (names.get(p.createdById) ?? null) : null,
    createdAt: p.createdAt.toISOString(),
    items: p.items.map((i) => ({ ...i, sendOn: day(i.sendOn) })),
  };
}

/** The names of the people who made these plans, from their membership of this organisation. */
export async function plannerNames(
  organisationId: string,
  ids: readonly (string | null)[],
): Promise<Map<string, string>> {
  const people = [...new Set(ids)].filter((id): id is string => !!id);
  if (!people.length) return new Map();
  const members = await tenantDb(organisationId).membership.findMany({
    where: { userId: { in: people } },
    select: { userId: true, user: { select: { name: true } } },
  });
  return new Map(members.map((m) => [m.userId, m.user.name]));
}

/** Content studio for anyone who can message customers: the kit and the latest plans. */
export async function getStudio(user: SessionUser): Promise<StudioData> {
  assertCan(user, "engagement.log");
  const db = tenantDb(user.organisationId);
  const [org, plans] = await Promise.all([
    db.organisation.findFirst({ where: { id: user.organisationId }, select: { brandKit: true } }),
    db.contentPlan.findMany({ orderBy: { createdAt: "desc" }, take: 50, select: PLAN_SELECT }),
  ]);
  const names = await plannerNames(
    user.organisationId,
    plans.map((p) => p.createdById),
  );
  return {
    kit: readBrandKit(org?.brandKit),
    kitSaved: org?.brandKit != null,
    plans: plans.map((p) => toPlanRow(p, names)),
  };
}

export function studioViewer(user: SessionUser): StudioViewer {
  return {
    id: user.id,
    canEditKit: KIT_EDITORS.includes(user.role),
    canDeleteAny: user.role === Role.ADMIN || user.role === Role.MANAGER,
  };
}

/**
 * The brand kit as Brutus gets it with a draft. Never throws: a draft goes on without the kit
 * rather than fail because of it.
 */
export async function brandForDrafts(organisationId: string): Promise<BrandForDraft> {
  try {
    const org = await tenantDb(organisationId).organisation.findFirst({
      where: { id: organisationId },
      select: { brandKit: true },
    });
    return brandForDraft(readBrandKit(org?.brandKit));
  } catch {
    return { facts: [], avoid: [] };
  }
}
