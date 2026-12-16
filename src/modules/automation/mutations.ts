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

import { formatFor } from "@/lib/format";
import { generateNarrativeResult } from "@/lib/llm";
import type { NarrativeDeps } from "@/lib/narrative-client";
import { getStageConfig } from "@/modules/pipeline/queries";
import { listSectorOptions } from "@/modules/sectors/queries";

import {
  buildRulePrompt,
  describeRule,
  parseRuleDraft,
  type DraftContext,
  type DraftRule,
} from "./draft";
import {
  getRuleOptions,
  getRulePresets,
  RULE_FIELDS,
  RULE_MANAGERS,
  type SavedRule,
} from "./queries";
import { STARTER_RULES, type Action, type Conditions, type StarterRule } from "./service";
import { presetKeySchema, ruleIdSchema, ruleInputSchemaFor, ruleSentenceSchema } from "./types";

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

/** The rule schema for the organisation: its currency, or counts when deals count (E21-02). */
const ruleSchemaFor = (locale: { currency: string; unit?: unknown }) =>
  ruleInputSchemaFor(locale.currency, locale.unit !== undefined);

const json = (v: unknown) => JSON.parse(JSON.stringify(v)) as object;

export async function createRule(user: SessionUser, raw: unknown): Promise<SavedRule> {
  assertRole(user, RULE_MANAGERS);
  const rule = parseInput(ruleSchemaFor(await getOrganisationLocale(user.organisationId)), raw);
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
  const rule = parseInput(ruleSchemaFor(await getOrganisationLocale(user.organisationId)), raw);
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

/** A ready-made rule saved as it is, switched off, audited. The caller checks role and name. */
function insertStarter(user: SessionUser, starter: StarterRule): Promise<SavedRule> {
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
}

/**
 * Adds the starter rules not there yet (by name), switched off. Returns how many were added.
 * E22-06: an industry pack passes its own list.
 */
export async function addStarterRules(
  user: SessionUser,
  rules: readonly StarterRule[] = STARTER_RULES,
): Promise<number> {
  assertRole(user, RULE_MANAGERS);
  const db = tenantDb(user.organisationId);
  const have = new Set(
    (await db.automationRule.findMany({ select: { name: true } })).map((r) => r.name.toLowerCase()),
  );
  let added = 0;
  for (const starter of rules) {
    if (have.has(starter.name.toLowerCase())) continue;
    await insertStarter(user, starter);
    have.add(starter.name.toLowerCase());
    added += 1;
  }
  return added;
}

/**
 * Page review: one ready-made rule in one click, named by its key and looked up in this
 * organisation's own presets (never taken from the browser), added switched off.
 */
export async function addPresetRule(user: SessionUser, rawKey: unknown): Promise<SavedRule> {
  assertRole(user, RULE_MANAGERS);
  const key = parseInput(presetKeySchema, rawKey);
  const preset = (await getRulePresets(user)).find((p) => p.key === key);
  if (!preset) throw new AppError("NOT_FOUND", "That ready-made rule is not available.");
  const taken = await tenantDb(user.organisationId).automationRule.findFirst({
    where: { name: { equals: preset.name, mode: "insensitive" } },
    select: { id: true },
  });
  if (taken) throw new AppError("CONFLICT", "That rule is already in your list.");
  return insertStarter(user, preset);
}

/** Every ready-made rule for this organisation not there yet, switched off. */
export async function addAllPresetRules(user: SessionUser): Promise<number> {
  assertRole(user, RULE_MANAGERS);
  return addStarterRules(user, await getRulePresets(user));
}

/** Brutus has this long to draft a rule; after that the admin builds it themselves. */
const RULE_DRAFT_TIMEOUT_MS = 15_000;

export type RuleDraftResult =
  | { kind: "rule"; rule: DraftRule; steps: string[] }
  | { kind: "cannot"; reason: string }
  | { kind: "unavailable" };

/**
 * E21-07: Automations, Describe it. Brutus drafts a rule from the admin's sentence in the
 * existing rule schema; nothing is saved here. A reply that names anything the organisation
 * does not have is refused (`parseRuleDraft`); what rules cannot do is said, never invented.
 */
export async function draftRuleFromWords(
  user: SessionUser,
  raw: unknown,
  deps: Partial<NarrativeDeps> = {},
): Promise<RuleDraftResult> {
  assertRole(user, RULE_MANAGERS);
  const { sentence } = parseInput(ruleSentenceSchema, raw);
  const db = tenantDb(user.organisationId);
  const [locale, stages, sectors, options] = await Promise.all([
    getOrganisationLocale(user.organisationId),
    getStageConfig(db),
    listSectorOptions(db),
    getRuleOptions(user),
  ]);
  const ctx: DraftContext = {
    currency: locale.currency,
    counts: locale.unit !== undefined,
    stages: stages.map((s) => ({ key: s.stage, name: s.name })),
    sectors: sectors.filter((s) => !s.archived).map((s) => ({ key: s.key, name: s.name })),
    owners: options.owners,
    templates: options.templates,
  };
  const prompt = buildRulePrompt(sentence, ctx);
  const out = await generateNarrativeResult(
    user.organisationId,
    {
      kind: "AUTOMATION_DRAFT",
      refId: `${user.organisationId}:automation`,
      prompt,
      task: { kind: "draft", instructions: prompt },
      fallback: "",
      accept: (reply) => {
        const checked = parseRuleDraft(reply, ctx);
        return checked.ok ? { ok: true, text: reply } : { ok: false, reason: checked.reason };
      },
    },
    { timeoutMs: RULE_DRAFT_TIMEOUT_MS, ...deps },
  );
  if (out.template) return { kind: "unavailable" };
  const checked = parseRuleDraft(out.text, ctx);
  if (!checked.ok) return { kind: "unavailable" };
  if ("cannot" in checked) return { kind: "cannot", reason: checked.cannot };
  return {
    kind: "rule",
    rule: checked.rule,
    steps: describeRule(checked.rule, ctx, formatFor(locale).value),
  };
}
