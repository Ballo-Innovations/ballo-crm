// automation module - reads (E14-05). Every read goes through tenantDb for one organisation.

import "server-only";

import { Role, type Prisma } from "@prisma/client";

import { tenantDb } from "@/lib/tenant-db";
import { AppError } from "@/lib/errors";
import { assertRole, type RbacUser } from "@/lib/rbac";
import { parseInput } from "@/lib/validation";
import { getIndustryView } from "@/modules/industry/queries";

import {
  RUN_LOG_SIZE,
  rulePresets,
  type Action,
  type Conditions,
  type RulePreset,
  type TriggerKey,
} from "./service";
import { ruleIdSchema, type RuleOptions, type RuleView, type RunView } from "./types";

/** Who may build, change, switch and delete rules. */
export const RULE_MANAGERS: readonly Role[] = [Role.ADMIN, Role.MANAGER];

export const RULE_FIELDS = {
  id: true,
  name: true,
  trigger: true,
  conditions: true,
  actions: true,
  enabled: true,
  updatedAt: true,
} as const;

export type SavedRule = Prisma.AutomationRuleGetPayload<{ select: typeof RULE_FIELDS }>;

export function toRuleView(r: SavedRule, lastRunAt: Date | null = null): RuleView {
  return {
    id: r.id,
    name: r.name,
    trigger: r.trigger as TriggerKey,
    conditions: (r.conditions ?? {}) as Conditions,
    actions: (Array.isArray(r.actions) ? r.actions : []) as Action[],
    enabled: r.enabled,
    updatedAt: r.updatedAt.toISOString(),
    lastRunAt: lastRunAt?.toISOString() ?? null,
  };
}

export async function listRules(user: RbacUser): Promise<RuleView[]> {
  assertRole(user, RULE_MANAGERS);
  const db = tenantDb(user.organisationId);
  const [rules, last] = await Promise.all([
    db.automationRule.findMany({
      select: RULE_FIELDS,
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    }),
    db.automationRun.groupBy({ by: ["ruleId"], _max: { at: true } }),
  ]);
  const lastAt = new Map(last.map((l) => [l.ruleId, l._max.at ?? null]));
  return rules.map((r) => toRuleView(r, lastAt.get(r.id) ?? null));
}

/** The people a rule can filter on or assign to, and the SMS templates it can send. */
export async function getRuleOptions(user: RbacUser): Promise<RuleOptions> {
  assertRole(user, RULE_MANAGERS);
  const db = tenantDb(user.organisationId);
  const [owners, templates] = await Promise.all([
    db.user.findMany({
      where: {
        memberships: {
          some: {
            organisationId: user.organisationId,
            active: true,
            role: { in: [Role.REP, Role.MANAGER, Role.ADMIN] },
          },
        },
      },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    db.messageTemplate.findMany({
      where: { active: true, channel: "SMS" },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
  ]);
  return { owners, templates };
}

/**
 * The ready-made rules for this organisation (page review): its pack's own, then the general
 * ones it lacks, in its words; contract and renewal ones only while Contracts is on.
 */
export async function getRulePresets(user: RbacUser): Promise<RulePreset[]> {
  assertRole(user, RULE_MANAGERS);
  return rulePresets(await getIndustryView(user.organisationId));
}

/** A rule's newest runs, each with the record it ran for and a link to it. */
export async function listRuleRuns(user: RbacUser, rawId: unknown): Promise<RunView[]> {
  assertRole(user, RULE_MANAGERS);
  const id = parseInput(ruleIdSchema, rawId);
  const db = tenantDb(user.organisationId);
  const rule = await db.automationRule.findFirst({ where: { id }, select: { id: true } });
  if (!rule) throw new AppError("NOT_FOUND", "That rule is not available.");
  const runs = await db.automationRun.findMany({
    where: { ruleId: id },
    orderBy: [{ at: "desc" }, { id: "desc" }],
    take: RUN_LOG_SIZE,
  });
  const idsOf = (entity: string) => runs.filter((r) => r.entity === entity).map((r) => r.entityId);
  const [leads, deals, tasks, contracts, subs] = await Promise.all([
    db.lead.findMany({ where: { id: { in: idsOf("Lead") } }, select: { id: true, company: true } }),
    db.opportunity.findMany({
      where: { id: { in: idsOf("Opportunity") } },
      select: { id: true, name: true },
    }),
    db.task.findMany({ where: { id: { in: idsOf("Task") } }, select: { id: true, title: true } }),
    db.contract.findMany({
      where: { id: { in: idsOf("Contract") } },
      select: { id: true, title: true, accountId: true },
    }),
    db.subscription.findMany({
      where: { id: { in: idsOf("Subscription") } },
      select: { id: true, productCode: true, account: { select: { id: true, name: true } } },
    }),
  ]);
  const label = new Map<string, { label: string; href: string | null }>();
  for (const l of leads) label.set(l.id, { label: l.company, href: `/leads?open=${l.id}` });
  for (const d of deals) label.set(d.id, { label: d.name, href: `/pipeline?open=${d.id}` });
  for (const t of tasks) label.set(t.id, { label: t.title, href: "/tasks" });
  for (const c of contracts) label.set(c.id, { label: c.title, href: `/contracts?open=${c.id}` });
  for (const s of subs) {
    label.set(s.id, {
      label: `${s.account.name} (${s.productCode})`,
      href: `/accounts?open=${s.account.id}`,
    });
  }
  return runs.map((r) => ({
    id: r.id,
    at: r.at.toISOString(),
    entity: r.entity,
    entityId: r.entityId,
    label: label.get(r.entityId)?.label ?? "A record since removed",
    href: label.get(r.entityId)?.href ?? null,
    status: r.status,
    error: r.error,
  }));
}
