// automation module - running rules (E14-05). Called after the change a rule reacts to has
// been saved: nothing here throws back to the caller, so a failed action is logged on the
// rule's run and never blocks the change that set it off.

import "server-only";

import { Role, type Prisma } from "@prisma/client";

import { OPEN_STAGE_FILTER } from "@/modules/pipeline/types";

import { withAudit } from "@/lib/audit";
import { tenantDb, type TenantClient } from "@/lib/tenant-db";
import type { RegistryDeps } from "@/modules/integrations/registry";
import { getAdapter } from "@/modules/integrations/registry";
import { createNotifications } from "@/modules/notifications/mutations";
import type { NotificationDraft } from "@/modules/notifications/types";
import { mergeTemplate, unfilledFieldsError } from "@/modules/templates/service";

import {
  MAX_CHAIN,
  TRIGGERS,
  actionFits,
  daysBetween,
  planRun,
  timedRunDue,
  type Action,
  type AutomationEvent,
  type Conditions,
  type Target,
  type TriggerKey,
} from "./service";

export type EngineDeps = { now?: Date; integrations?: Partial<RegistryDeps> };

type Rule = {
  id: string;
  name: string;
  trigger: string;
  enabled: boolean;
  conditions: Conditions;
  actions: Action[];
};

const DAY_MS = 24 * 60 * 60 * 1000;
const BATCH = 200;

function toRule(r: {
  id: string;
  name: string;
  trigger: string;
  enabled: boolean;
  conditions: Prisma.JsonValue;
  actions: Prisma.JsonValue;
}): Rule {
  return {
    ...r,
    conditions: (r.conditions ?? {}) as Conditions,
    actions: (Array.isArray(r.actions) ? r.actions : []) as Action[],
  };
}

function report(what: string, organisationId: string, err: unknown) {
  process.stderr.write(`[automation] ${what} failed for ${organisationId}: ${String(err)}\n`);
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

/**
 * Runs the organisation's switched-on rules for one event and logs a run per matching rule.
 * `only` limits it to some rules (the timed triggers pass the ones not yet run for the record).
 * Never throws.
 */
export async function dispatchAutomation(
  organisationId: string,
  event: AutomationEvent,
  deps: EngineDeps = {},
  only?: (ruleId: string) => boolean,
): Promise<void> {
  try {
    if ((event.causedBy?.length ?? 0) > MAX_CHAIN) return;
    const db = tenantDb(organisationId);
    const rows = await db.automationRule.findMany({
      where: { enabled: true, trigger: event.trigger },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    const rules = rows.map(toRule).filter((r) => !only || only(r.id));
    if (!rules.length) return;
    for (const plan of planRun(rules, event)) {
      if (plan.status === "SKIPPED") {
        await logRun(db, plan.rule.id, event, "SKIPPED", plan.reason, deps.now);
        continue;
      }
      const errors: string[] = [];
      for (const action of plan.actions) {
        try {
          await runAction(db, organisationId, plan.rule, action, event, deps);
        } catch (err) {
          errors.push(message(err));
        }
      }
      if (plan.dropped) {
        errors.push(`${plan.dropped} more actions skipped: one change runs at most 10.`);
      }
      await logRun(
        db,
        plan.rule.id,
        event,
        errors.length ? "FAILED" : "OK",
        errors.join(" "),
        deps.now,
      );
    }
  } catch (err) {
    report(`rules for ${event.trigger}`, organisationId, err);
  }
}

async function logRun(
  db: TenantClient,
  ruleId: string,
  event: AutomationEvent,
  status: "OK" | "FAILED" | "SKIPPED",
  error: string,
  /** The engine's clock (a scheduled run, a test); the database's when not given. */
  at?: Date,
) {
  await db.automationRun.create({
    data: {
      ...(at ? { at } : {}),
      ruleId,
      entity: event.entity,
      entityId: event.entityId,
      status,
      error: error ? error.slice(0, 500) : null,
    },
  });
}

const hrefOf = (t: Target) =>
  t.kind === "lead"
    ? `/leads?open=${t.id}`
    : t.kind === "opportunity"
      ? `/pipeline?open=${t.id}`
      : `/accounts?open=${t.id}`;

async function runAction(
  db: TenantClient,
  organisationId: string,
  rule: Rule,
  action: Action,
  event: AutomationEvent,
  deps: EngineDeps,
) {
  const target = event.target;
  const unfit = actionFits(action, target);
  if (unfit) throw new Error(unfit);
  const now = deps.now ?? new Date();

  switch (action.type) {
    case "CREATE_TASK": {
      if (!target.ownerId) throw new Error("The record has no owner to give the task to.");
      await db.task.create({
        data: {
          title: action.title,
          note: `Added by the rule "${rule.name}".`,
          dueAt: new Date(now.getTime() + action.dueInDays * DAY_MS),
          ownerId: target.ownerId,
          source: "AUTOMATION",
          leadId: target.kind === "lead" ? target.id : null,
          opportunityId: target.kind === "opportunity" ? target.id : null,
          accountId: target.kind === "account" ? target.id : null,
        },
      });
      return;
    }
    case "NOTIFY": {
      const to = action.who === "OWNER" ? [target.ownerId] : await managersOf(db, target.ownerId);
      if (!to.some(Boolean)) {
        throw new Error(
          action.who === "OWNER"
            ? "The record has no owner to tell."
            : "There is no manager to tell.",
        );
      }
      const drafts: NotificationDraft[] = to.map((userId) => ({
        userId,
        kind: "INSIGHT",
        title: `${rule.name}: ${target.label}`,
        body: action.message,
        href: hrefOf(target),
      }));
      await createNotifications(organisationId, drafts, null);
      return;
    }
    case "ASSIGN_OWNER": {
      const member = await db.membership.findFirst({
        where: {
          userId: action.userId,
          active: true,
          role: { in: [Role.REP, Role.MANAGER, Role.ADMIN] },
        },
        select: { userId: true },
      });
      if (!member) throw new Error("The chosen owner is no longer active here.");
      if (target.ownerId === action.userId) return;
      const entity =
        target.kind === "lead" ? "Lead" : target.kind === "opportunity" ? "Opportunity" : "Account";
      await withAudit(
        {
          actor: null,
          organisationId,
          entity,
          entityId: target.id,
          action: "UPDATE",
          before: { ownerId: target.ownerId },
          after: { ownerId: action.userId },
        },
        async () => {
          const data = { ownerId: action.userId };
          if (target.kind === "lead") await db.lead.update({ where: { id: target.id }, data });
          else if (target.kind === "opportunity")
            await db.opportunity.update({ where: { id: target.id }, data });
          else await db.account.update({ where: { id: target.id }, data });
          return null;
        },
      );
      return;
    }
    case "SET_LEAD_STATUS": {
      const lead = await db.lead.findFirst({
        where: { id: target.id },
        select: { status: true },
      });
      if (!lead) throw new Error("The lead is gone.");
      if (lead.status === "CONVERTED")
        throw new Error("The lead is converted, so it keeps its status.");
      if (lead.status === action.status) return;
      await withAudit(
        {
          actor: null,
          organisationId,
          entity: "Lead",
          entityId: target.id,
          action: "UPDATE",
          before: { status: lead.status },
          after: { status: action.status },
        },
        () => db.lead.update({ where: { id: target.id }, data: { status: action.status } }),
      );
      // The change is a status change like any other; the loop guard keeps this rule out.
      await fireLeadEvent(organisationId, "LEAD_STATUS_CHANGED", target.id, deps, [
        ...(event.causedBy ?? []),
        rule.id,
      ]);
      return;
    }
    case "SEND_TEMPLATE": {
      if (target.kind !== "lead") throw new Error("Sending a template needs a lead.");
      if (!target.phone) throw new Error("The lead has no phone number.");
      const template = await db.messageTemplate.findFirst({
        where: { id: action.templateId, active: true },
        select: { body: true, channel: true },
      });
      if (!template) throw new Error("The template is switched off or deleted.");
      if (template.channel !== "SMS") throw new Error("Only SMS templates can be sent by a rule.");
      const digits = target.phone.replace(/\D/g, "");
      const blocked = await db.doNotContact.findFirst({
        where: { kind: "PHONE", value: { in: [target.phone, digits, `+${digits}`] } },
        select: { id: true },
      });
      if (blocked) throw new Error("Not sent: the number is on the do-not-contact list.");
      const lead = await db.lead.findFirst({
        where: { id: target.id },
        select: { company: true, contactName: true, ownerId: true },
      });
      const owner = lead?.ownerId
        ? await db.user.findFirst({ where: { id: lead.ownerId }, select: { name: true } })
        : null;
      const merged = mergeTemplate(template.body, {
        contactFirstName: lead?.contactName.trim().split(/\s+/)[0],
        company: lead?.company,
        ownerName: owner?.name,
      });
      const unfilled = unfilledFieldsError(merged.text);
      if (unfilled) throw new Error(`Not sent. ${unfilled}`);
      const res = await getAdapter("sms", { ...deps.integrations, organisationId }).send(
        target.phone,
        merged.text,
      );
      if (!res.ok)
        throw new Error(`Not sent: ${res.error.message || "the service did not answer"}.`);
      if (res.data.status === "FAILED") throw new Error("Not sent: the provider rejected it.");
      return;
    }
  }
}

/**
 * Who an escalation goes to: the manager of the owner's team, or of the nearest team above it
 * that has one (E18-02); else the MANAGERs in the owner's team; else the admins.
 */
async function managersOf(db: TenantClient, ownerId: string | null): Promise<string[]> {
  const team = ownerId
    ? (await db.membership.findFirst({ where: { userId: ownerId }, select: { teamId: true } }))
        ?.teamId
    : null;
  if (team) {
    const teams = await db.team.findMany({
      select: { id: true, parentTeamId: true, managerId: true },
    });
    const byId = new Map(teams.map((t) => [t.id, t]));
    const seen = new Set<string>();
    for (let t = byId.get(team); t && !seen.has(t.id); t = byId.get(t.parentTeamId ?? "")) {
      seen.add(t.id);
      if (t.managerId && t.managerId !== ownerId) return [t.managerId];
    }
    const managers = await db.membership.findMany({
      where: { teamId: team, role: Role.MANAGER, active: true },
      select: { userId: true },
    });
    if (managers.length) return managers.map((m) => m.userId);
  }
  const admins = await db.membership.findMany({
    where: { role: Role.ADMIN, active: true },
    select: { userId: true },
  });
  return admins.map((m) => m.userId);
}

// ---------- events from changes ----------

const LEAD_SELECT = {
  id: true,
  company: true,
  ownerId: true,
  phone: true,
  sector: true,
  channel: true,
  status: true,
  grade: true,
} as const;

/** A lead was created, changed status or wrote in. Never throws. */
export async function fireLeadEvent(
  organisationId: string,
  trigger: Extract<TriggerKey, "LEAD_CREATED" | "LEAD_STATUS_CHANGED" | "MESSAGE_RECEIVED">,
  leadId: string,
  deps: EngineDeps = {},
  causedBy?: string[],
): Promise<void> {
  try {
    const lead = await tenantDb(organisationId).lead.findFirst({
      where: { id: leadId },
      select: LEAD_SELECT,
    });
    if (!lead) return;
    await dispatchAutomation(
      organisationId,
      {
        trigger,
        entity: "Lead",
        entityId: lead.id,
        facts: {
          grade: lead.grade,
          sector: lead.sector,
          ownerId: lead.ownerId,
          channel: lead.channel,
          leadStatus: lead.status,
        },
        target: {
          kind: "lead",
          id: lead.id,
          ownerId: lead.ownerId,
          label: lead.company,
          phone: lead.phone,
        },
        causedBy,
      },
      deps,
    );
    // E21-14: journeys that start on a new lead or a lead status. Never blocks the rules.
    if (trigger !== "MESSAGE_RECEIVED") {
      const { enrolByTrigger } = await import("@/modules/campaigns/sequences");
      await enrolByTrigger(
        organisationId,
        trigger === "LEAD_CREATED"
          ? { kind: "LEAD_CREATED", leadId: lead.id }
          : { kind: "LEAD_STATUS", status: lead.status, leadId: lead.id },
      );
    }
  } catch (err) {
    report(trigger, organisationId, err);
  }
}

const DEAL_SELECT = {
  id: true,
  name: true,
  ownerId: true,
  accountId: true,
  stage: true,
  grade: true,
  amount: true,
  lastActivityAt: true,
  createdAt: true,
  account: { select: { sector: true } },
} as const;

type DealRow = Prisma.OpportunityGetPayload<{ select: typeof DEAL_SELECT }>;

function dealEvent(trigger: TriggerKey, deal: DealRow, days?: number): AutomationEvent {
  return {
    trigger,
    entity: "Opportunity",
    entityId: deal.id,
    facts: {
      grade: deal.grade,
      stage: deal.stage,
      sector: deal.account.sector,
      amount: deal.amount,
      ownerId: deal.ownerId,
      days,
    },
    target: {
      kind: "opportunity",
      id: deal.id,
      ownerId: deal.ownerId,
      label: deal.name,
      accountId: deal.accountId,
    },
  };
}

/** A deal moved stage. Never throws. */
export async function fireDealStageChanged(
  organisationId: string,
  opportunityId: string,
  deps: EngineDeps = {},
): Promise<void> {
  try {
    const deal = await tenantDb(organisationId).opportunity.findFirst({
      where: { id: opportunityId },
      select: DEAL_SELECT,
    });
    if (!deal) return;
    await dispatchAutomation(organisationId, dealEvent("DEAL_STAGE_CHANGED", deal), deps);
    // E21-14: journeys that start when a deal reaches a stage.
    const { enrolByTrigger } = await import("@/modules/campaigns/sequences");
    await enrolByTrigger(organisationId, {
      kind: "DEAL_STAGE",
      stage: String(deal.stage),
      opportunityId: deal.id,
    });
  } catch (err) {
    report("DEAL_STAGE_CHANGED", organisationId, err);
  }
}

/** A contract was fully signed. Never throws. */
export async function fireContractSigned(
  organisationId: string,
  contractId: string,
  deps: EngineDeps = {},
): Promise<void> {
  try {
    const contract = await tenantDb(organisationId).contract.findFirst({
      where: { id: contractId },
      select: {
        id: true,
        account: { select: { id: true, name: true, ownerId: true, sector: true } },
      },
    });
    if (!contract) return;
    const a = contract.account;
    await dispatchAutomation(
      organisationId,
      {
        trigger: "CONTRACT_SIGNED",
        entity: "Contract",
        entityId: contract.id,
        facts: { sector: a.sector, ownerId: a.ownerId },
        target: { kind: "account", id: a.id, ownerId: a.ownerId, label: a.name },
      },
      deps,
    );
  } catch (err) {
    report("CONTRACT_SIGNED", organisationId, err);
  }
}

// ---------- timed triggers ----------

/** When each of these rules last ran for each of these records. */
async function lastRuns(db: TenantClient, ruleIds: string[], entityIds: string[]) {
  const rows = await db.automationRun.groupBy({
    by: ["ruleId", "entityId"],
    where: { ruleId: { in: ruleIds }, entityId: { in: entityIds } },
    _max: { at: true },
  });
  return new Map(rows.map((r) => [`${r.ruleId}:${r.entityId}`, r._max.at ?? null]));
}

/**
 * Runs the idle-deal, overdue-task and renewal rules: from the scheduler's tick and the nightly
 * job. Each rule runs once per record per stretch (see timedRunDue). Never throws; returns how
 * many records were looked at.
 */
export async function runTimedAutomations(
  organisationId: string,
  deps: EngineDeps = {},
): Promise<number> {
  const now = deps.now ?? new Date();
  const timed = TRIGGERS.filter((t) => t.timed).map((t) => t.key as string);
  let seen = 0;
  try {
    const db = tenantDb(organisationId);
    const rules = (
      await db.automationRule.findMany({ where: { enabled: true, trigger: { in: timed } } })
    ).map(toRule);
    if (!rules.length) return 0;
    const ids = (trigger: TriggerKey) =>
      rules.filter((r) => r.trigger === trigger).map((r) => r.id);
    const daysOf = (trigger: TriggerKey) =>
      rules.filter((r) => r.trigger === trigger).map((r) => r.conditions.days ?? 0);

    const idleRules = ids("DEAL_IDLE");
    if (idleRules.length) {
      const fewest = Math.min(...daysOf("DEAL_IDLE"));
      const cutoff = new Date(now.getTime() - fewest * DAY_MS);
      const deals = await db.opportunity.findMany({
        where: {
          stage: OPEN_STAGE_FILTER,
          lastActivityAt: { lte: cutoff },
        },
        select: DEAL_SELECT,
        take: BATCH,
      });
      const last = await lastRuns(
        db,
        idleRules,
        deals.map((d) => d.id),
      );
      for (const deal of deals) {
        const since = deal.lastActivityAt;
        seen += 1;
        await dispatchAutomation(
          organisationId,
          dealEvent("DEAL_IDLE", deal, daysBetween(since, now)),
          deps,
          (ruleId) => timedRunDue("DEAL_IDLE", last.get(`${ruleId}:${deal.id}`) ?? null, since),
        );
      }
    }

    const taskRules = ids("TASK_OVERDUE");
    if (taskRules.length) {
      const tasks = await db.task.findMany({
        where: { doneAt: null, dueAt: { lt: now } },
        select: {
          id: true,
          title: true,
          ownerId: true,
          lead: { select: { id: true, company: true, ownerId: true, phone: true } },
          opportunity: { select: { id: true, name: true, ownerId: true, accountId: true } },
          account: { select: { id: true, name: true, ownerId: true } },
        },
        orderBy: { dueAt: "asc" },
        take: BATCH,
      });
      const last = await lastRuns(
        db,
        taskRules,
        tasks.map((t) => t.id),
      );
      for (const task of tasks) {
        const target: Target | null = task.lead
          ? {
              kind: "lead",
              id: task.lead.id,
              ownerId: task.ownerId,
              label: task.lead.company,
              phone: task.lead.phone,
            }
          : task.opportunity
            ? {
                kind: "opportunity",
                id: task.opportunity.id,
                ownerId: task.ownerId,
                label: task.opportunity.name,
                accountId: task.opportunity.accountId,
              }
            : task.account
              ? {
                  kind: "account",
                  id: task.account.id,
                  ownerId: task.ownerId,
                  label: task.account.name,
                }
              : null;
        if (!target) continue;
        seen += 1;
        await dispatchAutomation(
          organisationId,
          {
            trigger: "TASK_OVERDUE",
            entity: "Task",
            entityId: task.id,
            facts: { ownerId: task.ownerId },
            target: { ...target, label: `${task.title} (${target.label})` },
          },
          deps,
          (ruleId) => timedRunDue("TASK_OVERDUE", last.get(`${ruleId}:${task.id}`) ?? null, null),
        );
      }
    }

    const renewalRules = ids("RENEWAL_DUE");
    if (renewalRules.length) {
      const most = Math.max(...daysOf("RENEWAL_DUE"));
      const subs = await db.subscription.findMany({
        where: {
          active: true,
          endDate: { gte: now, lte: new Date(now.getTime() + most * DAY_MS) },
        },
        select: {
          id: true,
          annualValue: true,
          endDate: true,
          productCode: true,
          account: { select: { id: true, name: true, ownerId: true, sector: true } },
        },
        orderBy: { endDate: "asc" },
        take: BATCH,
      });
      const last = await lastRuns(
        db,
        renewalRules,
        subs.map((s) => s.id),
      );
      for (const sub of subs) {
        const a = sub.account;
        seen += 1;
        await dispatchAutomation(
          organisationId,
          {
            trigger: "RENEWAL_DUE",
            entity: "Subscription",
            entityId: sub.id,
            facts: {
              sector: a.sector,
              ownerId: a.ownerId,
              amount: sub.annualValue,
              days: daysBetween(now, sub.endDate!),
            },
            target: {
              kind: "account",
              id: a.id,
              ownerId: a.ownerId,
              label: `${a.name} (${sub.productCode})`,
            },
          },
          deps,
          (ruleId) => timedRunDue("RENEWAL_DUE", last.get(`${ruleId}:${sub.id}`) ?? null, null),
        );
      }
    }
  } catch (err) {
    report("timed rules", organisationId, err);
  }
  return seen;
}
