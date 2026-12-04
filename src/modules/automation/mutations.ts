// automation module - writes (E14-05). Each: role check -> zod parse -> withAudit.

import "server-only";

import { Role } from "@prisma/client";

import type { SessionUser } from "@/lib/auth";
import { withAudit } from "@/lib/audit";
import { getOrganisationLocale } from "@/lib/organisation";
import { tenantDb } from "@/lib/tenant-db";
import { AppError } from "@/lib/errors";
import { assertRole } from "@/lib/rbac";
import { parseInput } from "@/lib/validation";

import { RULE_FIELDS, RULE_MANAGERS, type SavedRule } from "./queries";
import { STARTER_RULES, type Action, type Conditions } from "./service";
import { ruleIdSchema, ruleInputSchemaFor } from "./types";

const NAME_TAKEN = "Another rule already has this name.";

async function findRule(user: SessionUser, rawId: unknown): Promise<SavedRule> {
  const id = parseInput(ruleIdSchema, rawId);
  const rule = await tenantDb(user.organisationId).automationRule.findFirst({
    where: { id },
    select: RULE_FIELDS,
  });
  if (!rule) throw new AppError("NOT_FOUND", "That rule is not available.");
  return rule;
}

/** The people and templates a rule names must be this organisation's. */
async function checkReferences(
  user: SessionUser,
  rule: { name: string; conditions: Conditions; actions: Action[] },
  exceptId?: string,
) {
  const db = tenantDb(user.organisationId);
  const taken = await db.automationRule.findFirst({
    where: {
      name: { equals: rule.name, mode: "insensitive" },
      NOT: exceptId ? { id: exceptId } : undefined,
    },
    select: { id: true },
  });
  if (taken) throw new AppError("VALIDATION", NAME_TAKEN, { name: NAME_TAKEN });

  const people = [
    ...(rule.conditions.ownerIds ?? []),
    ...rule.actions.flatMap((a) => (a.type === "ASSIGN_OWNER" ? [a.userId] : [])),
  ];
  if (people.length) {
    const found = await db.membership.findMany({
      where: {
        userId: { in: people },
        active: true,
        role: { in: [Role.REP, Role.MANAGER, Role.ADMIN] },
      },
      select: { userId: true },
    });
    const known = new Set(found.map((m) => m.userId));
    rule.actions.forEach((a, i) => {
      if (a.type === "ASSIGN_OWNER" && !known.has(a.userId)) {
        throw new AppError("VALIDATION", "Pick an owner from the list.", {
          [`actions.${i}.userId`]: "Pick an owner from the list.",
        });
      }
    });
    if ((rule.conditions.ownerIds ?? []).some((id) => !known.has(id))) {
      throw new AppError("VALIDATION", "Pick owners from the list.", {
        "conditions.ownerIds": "Pick owners from the list.",
      });
    }
  }
  for (const [i, a] of rule.actions.entries()) {
    if (a.type !== "SEND_TEMPLATE") continue;
    const template = await db.messageTemplate.findFirst({
      where: { id: a.templateId, active: true, channel: "SMS" },
      select: { id: true },
    });
    if (!template) {
      throw new AppError("VALIDATION", "Pick a switched-on SMS template.", {
        [`actions.${i}.templateId`]: "Pick a switched-on SMS template.",
      });
    }
  }
}

const json = (v: unknown) => JSON.parse(JSON.stringify(v)) as object;

export async function createRule(user: SessionUser, raw: unknown): Promise<SavedRule> {
  assertRole(user, RULE_MANAGERS);
  const rule = parseInput(
    ruleInputSchemaFor((await getOrganisationLocale(user.organisationId)).currency),
    raw,
  );
  await checkReferences(user, rule);
  return withAudit<SavedRule>(
    {
      actor: user,
      entity: "AutomationRule",
      entityId: (r) => r.id,
      action: "CREATE",
      after: (r: SavedRule) => r,
    },
    () =>
      tenantDb(user.organisationId).automationRule.create({
        data: {
          name: rule.name,
          trigger: rule.trigger,
          conditions: json(rule.conditions),
          actions: json(rule.actions),
          // A new rule starts off: someone switches it on once it reads right.
          enabled: false,
          createdById: user.id,
        },
        select: RULE_FIELDS,
      }),
  );
}

export async function updateRule(
  user: SessionUser,
  rawId: unknown,
  raw: unknown,
): Promise<SavedRule> {
  assertRole(user, RULE_MANAGERS);
  const rule = parseInput(
    ruleInputSchemaFor((await getOrganisationLocale(user.organisationId)).currency),
    raw,
  );
  const before = await findRule(user, rawId);
  await checkReferences(user, rule, before.id);
  return withAudit<SavedRule>(
    {
      actor: user,
      entity: "AutomationRule",
      entityId: before.id,
      action: "UPDATE",
      before,
      after: (r: SavedRule) => r,
    },
    () =>
      tenantDb(user.organisationId).automationRule.update({
        where: { id: before.id },
        data: {
          name: rule.name,
          trigger: rule.trigger,
          conditions: json(rule.conditions),
          actions: json(rule.actions),
        },
        select: RULE_FIELDS,
      }),
  );
}

export async function setRuleEnabled(
  user: SessionUser,
  rawId: unknown,
  enabled: boolean,
): Promise<SavedRule> {
  assertRole(user, RULE_MANAGERS);
  const before = await findRule(user, rawId);
  return withAudit<SavedRule>(
    {
      actor: user,
      entity: "AutomationRule",
      entityId: before.id,
      action: "UPDATE",
      before,
      after: (r: SavedRule) => r,
    },
    () =>
      tenantDb(user.organisationId).automationRule.update({
        where: { id: before.id },
        data: { enabled: enabled === true },
        select: RULE_FIELDS,
      }),
  );
}

export async function deleteRule(user: SessionUser, rawId: unknown): Promise<{ id: string }> {
  assertRole(user, RULE_MANAGERS);
  const before = await findRule(user, rawId);
  await withAudit(
    { actor: user, entity: "AutomationRule", entityId: before.id, action: "DELETE", before },
    () => tenantDb(user.organisationId).automationRule.delete({ where: { id: before.id } }),
  );
  return { id: before.id };
}

/** Adds the starter rules not there yet (by name), switched off. Returns how many were added. */
export async function addStarterRules(user: SessionUser): Promise<number> {
  assertRole(user, RULE_MANAGERS);
  const db = tenantDb(user.organisationId);
  const have = new Set(
    (await db.automationRule.findMany({ select: { name: true } })).map((r) => r.name.toLowerCase()),
  );
  let added = 0;
  for (const starter of STARTER_RULES) {
    if (have.has(starter.name.toLowerCase())) continue;
    await withAudit<SavedRule>(
      {
        actor: user,
        entity: "AutomationRule",
        entityId: (r) => r.id,
        action: "CREATE",
        after: (r: SavedRule) => r,
      },
      () =>
        db.automationRule.create({
          data: {
            name: starter.name,
            trigger: starter.trigger,
            conditions: json(starter.conditions),
            actions: json(starter.actions),
            enabled: false,
            createdById: user.id,
          },
          select: RULE_FIELDS,
        }),
    );
    added += 1;
  }
  return added;
}
