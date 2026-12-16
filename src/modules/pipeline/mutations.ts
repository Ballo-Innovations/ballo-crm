// pipeline module - writes. Each takes the signed-in user explicitly so it can be tested
// against a real database; `actions.ts` wraps them as server actions with the session user.
// Order per AGENTS.md: role check -> zod parse -> withAudit.

import "server-only";

import type { Prisma } from "@prisma/client";
import { z } from "zod";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { tenantDb, type TenantClient } from "@/lib/tenant-db";
import { AppError } from "@/lib/errors";
import { valueToStored } from "@/lib/goal-unit";
import {
  getOrganisationLocale,
  organisationIndustryRow,
  organisationPlan,
} from "@/lib/organisation";
import { pipelineLimit } from "@/lib/plans";
import { kindForConvert } from "@/modules/accounts/service";
import { accountReadFilter, assertCan, opportunityReadFilter } from "@/lib/rbac";
import { parseInput } from "@/lib/validation";
import { fireDealStageChanged, fireLeadEvent } from "@/modules/automation/engine";
import { recomputeAccountEngagementScore } from "@/modules/engagement/mutations";
import { pushWonOrder, type IntegrationDeps } from "@/modules/integrations/mutations";
import { moveLeadFiles } from "@/modules/files/mutations";
import { recordStageChange } from "@/modules/funnel/record";
import { startHandover } from "@/modules/handover/mutations";
import { customFieldsData, customValuesFor } from "@/modules/customfields/mutations";
import { withoutCustom } from "@/modules/customfields/service";
import { emitWebhookEvent } from "@/modules/webhooks/deliver";
import { stageEvents } from "@/modules/webhooks/service";
import { recomputeOpportunity, rollUpAccountHealth } from "@/modules/intelligence/mutations";
import { alertLeadOwner } from "@/modules/leadalerts/mutations";
import { postChatAlert } from "@/modules/connectors/mutations";
import { createNotification } from "@/modules/notifications/mutations";
import { assertSectorOffered } from "@/modules/sectors/queries";
import {
  accountDealCreated,
  dealAssigned,
  dealStageChanged,
  dealUpdated,
  leadBackFromNurture,
  leadConverted,
} from "@/modules/notifications/service";

import { canNurture, NURTURE_RETURN_STATUS, nurtureInputSchema, revisitTaskTitle } from "./nurture";
import { getPipelines, getStageConfig, getStageDealCounts, leadReadFilter } from "./queries";
import {
  accountForConvert,
  canEditLead,
  canEditOpportunity,
  closeFields,
  firstOpenStage,
  hasStage,
  isOpenStage,
  LEAD_QUICK_CHANGE,
  LEAD_UNDO_MINUTES,
  leadMoveBlock,
  type LeadMoveFields,
  parseLeadMove,
  planLeadMove,
  planLeadUndo,
  pipelineKeyFromName,
  pipelineOfStage,
  planStageSave,
  provisionalWeightedValue,
  resolveDealOwner,
  resolveLeadOwner,
  splitContactName,
  stageKeyFromName,
  stageName,
  stagesOfPipeline,
  withPersonCompany,
} from "./service";
import {
  activityInputSchema,
  convertLeadSchema,
  leadAssignSchema,
  leadBulkSchema,
  leadIdsSchema,
  leadInputSchema,
  LOST_STAGE,
  MAIN_PIPELINE,
  OPEN_STAGE_FILTER,
  opportunityInputSchema,
  type PipelineDef,
  pipelineInputSchema,
  stageChangeSchema,
  stageSettingsSchema,
  STARTER_STAGES,
  type StageConfig,
  type StageKey,
  WON_STAGE,
} from "./types";

const LEAD_FIELDS = {
  id: true,
  company: true,
  contactName: true,
  email: true,
  phone: true,
  sector: true,
  source: true,
  status: true,
  notes: true,
  ownerId: true,
  createdAt: true,
  revisitAt: true,
  nurtureReason: true,
  customFields: true,
} as const;

type SavedLead = { id: string; status: string; ownerId: string | null } & Record<string, unknown>;

/** A lead goes to the pool (null) or to an active member of the organisation. */
async function assertCanOwnLead(db: TenantClient, ownerId: string | null) {
  if (ownerId === null) return;
  const owner = await db.user.findFirst({
    where: {
      id: ownerId,
      memberships: { some: { organisationId: db.organisationId, active: true } },
    },
    select: { id: true },
  });
  if (!owner) {
    throw new AppError("VALIDATION", "Pick an active user to own the lead.", {
      ownerId: "Pick an active user to own the lead.",
    });
  }
}

export async function createLead(user: SessionUser, raw: unknown) {
  const db = tenantDb(user.organisationId);
  assertCan(user, "records.edit");
  const { serves } = await organisationIndustryRow(user.organisationId);
  const { ownerId: requested, ...data } = withoutCustom(
    parseInput(leadInputSchema, withPersonCompany(raw, serves)),
  );
  // A rep's new lead is theirs; a manager's goes to the pool unless they pick an owner.
  const ownerId = resolveLeadOwner(user, undefined, requested);
  await assertCanOwnLead(db, ownerId);
  if (data.sector) await assertSectorOffered(db, data.sector);
  // E18-03: the organisation's custom fields, checked against their definitions.
  const custom = customFieldsData(await customValuesFor(db, "LEAD", raw));
  return withAudit<SavedLead>(
    {
      actor: user,
      entity: "Lead",
      entityId: (l) => l.id,
      action: "CREATE",
      after: (l: SavedLead) => l,
    },
    () => db.lead.create({ data: { ...data, ...custom, ownerId }, select: LEAD_FIELDS }),
  ).then(async (lead) => {
    // Rules run after the save and never undo or block it (E14-05).
    await fireLeadEvent(user.organisationId, "LEAD_CREATED", lead.id);
    // E18-05: queued for the organisation's webhooks; sent in the background.
    await emitWebhookEvent(user.organisationId, "lead.created", { kind: "lead", id: lead.id });
    // E13-48: a lead made for someone else reaches them in the bell and by email.
    await alertLeadOwner(user.organisationId, {
      leadId: lead.id,
      reason: "NEW",
      actorId: user.id,
      bell: true,
    });
    return lead;
  });
}

export async function updateLead(user: SessionUser, leadId: string, raw: unknown) {
  const db = tenantDb(user.organisationId);
  assertCan(user, "records.edit");
  const before = await db.lead.findFirst({
    where: { AND: [await leadReadFilter(user), { id: leadId }] },
    select: LEAD_FIELDS,
  });
  if (!before) throw new AppError("NOT_FOUND", "That lead isn't available.");
  if (before.status === "CONVERTED") {
    throw new AppError("CONFLICT", "This lead has been converted; edit the opportunity instead.");
  }
  if (!canEditLead(user, { ownerId: before.ownerId })) {
    throw new AppError("FORBIDDEN", "Only the lead's owner or a manager can change it.");
  }
  const { serves } = await organisationIndustryRow(user.organisationId);
  const { ownerId: requested, ...parsed } = withoutCustom(
    parseInput(leadInputSchema, withPersonCompany(raw, serves)),
  );
  // A nurtured lead stays parked while its details are edited; Bring back ends the nurture.
  const data = before.status === "NURTURE" ? { ...parsed, status: before.status } : parsed;
  // Picking up an unassigned lead makes it the rep's; a manager or admin may reassign it.
  const ownerId = resolveLeadOwner(user, before.ownerId, requested);
  if (ownerId !== before.ownerId) await assertCanOwnLead(db, ownerId);
  if (data.sector) await assertSectorOffered(db, data.sector, { current: before.sector });
  const custom = customFieldsData(await customValuesFor(db, "LEAD", raw, before.customFields));
  return withAudit<SavedLead>(
    {
      actor: user,
      entity: "Lead",
      entityId: leadId,
      action: "UPDATE",
      before,
      after: (l: SavedLead) => l,
    },
    () =>
      db.lead.update({
        where: { id: leadId },
        data: { ...data, ...custom, ownerId },
        select: LEAD_FIELDS,
      }),
  ).then(async (lead) => {
    if (lead.status !== before.status) {
      await fireLeadEvent(user.organisationId, "LEAD_STATUS_CHANGED", lead.id);
    }
    // E13-48: the new owner hears of a lead given to them.
    if (lead.ownerId !== before.ownerId) {
      await alertLeadOwner(user.organisationId, {
        leadId: lead.id,
        reason: "ASSIGNED",
        actorId: user.id,
        bell: true,
      });
    }
    return lead;
  });
}

// ---------- Nurture (E14-08) ----------

/** The lead, if the user can see it and may change it. */
async function editableLead(user: SessionUser, leadId: string) {
  const db = tenantDb(user.organisationId);
  assertCan(user, "records.edit");
  const before = await db.lead.findFirst({
    where: { AND: [await leadReadFilter(user), { id: leadId }] },
    select: LEAD_FIELDS,
  });
  if (!before) throw new AppError("NOT_FOUND", "That lead isn't available.");
  if (!canEditLead(user, { ownerId: before.ownerId })) {
    throw new AppError("FORBIDDEN", "Only the lead's owner or a manager can change it.");
  }
  return before;
}

/**
 * Parks a lead that is not ready to buy: status NURTURE with the date to come back to it and,
 * optionally, why. It leaves the default list until then. An unowned lead becomes the rep's,
 * so someone is told when it returns.
 */
export async function nurtureLead(
  user: SessionUser,
  leadId: string,
  raw: unknown,
  now: Date = new Date(),
) {
  const db = tenantDb(user.organisationId);
  const before = await editableLead(user, leadId);
  if (!canNurture(before.status)) {
    throw new AppError(
      "CONFLICT",
      before.status === "NURTURE"
        ? "This lead is already being nurtured."
        : "This lead is closed, so it cannot be nurtured.",
    );
  }
  const data = parseInput(nurtureInputSchema(now), raw);
  const ownerId = resolveLeadOwner(user, before.ownerId, undefined);
  return withAudit<SavedLead>(
    {
      actor: user,
      entity: "Lead",
      entityId: leadId,
      action: "UPDATE",
      before,
      after: (l: SavedLead) => l,
    },
    () =>
      db.lead.update({
        where: { id: leadId },
        data: { ...data, status: "NURTURE", ownerId },
        select: LEAD_FIELDS,
      }),
  );
}

/** Ends a nurture early: the lead is back on the list as Contacted. The reason is kept. */
export async function resumeLead(user: SessionUser, leadId: string) {
  const db = tenantDb(user.organisationId);
  const before = await editableLead(user, leadId);
  if (before.status !== "NURTURE") {
    throw new AppError("CONFLICT", "This lead is not being nurtured.");
  }
  return withAudit<SavedLead>(
    {
      actor: user,
      entity: "Lead",
      entityId: leadId,
      action: "UPDATE",
      before,
      after: (l: SavedLead) => l,
    },
    () =>
      db.lead.update({
        where: { id: leadId },
        data: { status: NURTURE_RETURN_STATUS, revisitAt: null },
        select: LEAD_FIELDS,
      }),
  );
}

/**
 * Brings back every nurtured lead whose revisit date has come: Contacted again, with a task
 * for its owner due now and a notification. Run by the nightly job and whenever someone in the
 * organisation has the app open, so a lead returns on its date. Safe to run twice: a lead is
 * claimed by its status, so it returns once. Returns how many came back.
 */
export async function returnDueNurtureLeads(
  organisationId: string,
  now: Date = new Date(),
): Promise<number> {
  const db = tenantDb(organisationId);
  const due = await db.lead.findMany({
    where: { status: "NURTURE", revisitAt: { lte: now } },
    select: LEAD_FIELDS,
    orderBy: { revisitAt: "asc" },
    take: 200,
  });
  let returned = 0;
  for (const before of due) {
    const claimed = await db.lead.updateMany({
      where: { id: before.id, status: "NURTURE" },
      data: { status: NURTURE_RETURN_STATUS, revisitAt: null },
    });
    if (!claimed.count) continue;
    returned += 1;
    await withAudit(
      {
        actor: null,
        organisationId,
        entity: "Lead",
        entityId: before.id,
        action: "UPDATE",
        before: { status: before.status, revisitAt: before.revisitAt },
        after: { status: NURTURE_RETURN_STATUS, revisitAt: null },
      },
      async () => null,
    );
    if (!before.ownerId) continue;
    await db.task.create({
      data: {
        title: revisitTaskTitle(before.company),
        note: before.nurtureReason,
        dueAt: now,
        // The notification below is the reminder; no second "due now" for the same thing.
        dueNotifiedAt: now,
        ownerId: before.ownerId,
        source: "AUTOMATION",
        leadId: before.id,
      },
    });
    await createNotification(organisationId, leadBackFromNurture(before, "date"), null);
  }
  return returned;
}

// ---------- Quick changes from the list and the board (leads page review) ----------

const MOVE_FIELDS = {
  id: true,
  company: true,
  status: true,
  ownerId: true,
  firstTouchAt: true,
  revisitAt: true,
  nurtureReason: true,
  rejectedReason: true,
} as const;

type MovableLead = { id: string; company: string } & LeadMoveFields;

/** The lead for a quick change, if the user can see it and may change it. */
async function movableLead(user: SessionUser, leadId: string): Promise<MovableLead> {
  const db = tenantDb(user.organisationId);
  assertCan(user, "records.edit");
  const lead = await db.lead.findFirst({
    where: { AND: [await leadReadFilter(user), { id: leadId }] },
    select: MOVE_FIELDS,
  });
  if (!lead) throw new AppError("NOT_FOUND", "That lead isn't available.");
  const blocked = leadMoveBlock(lead.status);
  if (blocked) throw new AppError("CONFLICT", blocked);
  if (!canEditLead(user, { ownerId: lead.ownerId })) {
    throw new AppError("FORBIDDEN", "Only the lead's owner or a manager can change it.");
  }
  return lead;
}

/**
 * Saves a quick change with its audit row, marked as one so Undo can find it, and lets the
 * automation rules and the new owner know.
 */
async function saveQuickChange(
  user: SessionUser,
  before: MovableLead,
  data: Partial<LeadMoveFields>,
  via: string = LEAD_QUICK_CHANGE,
): Promise<MovableLead> {
  const db = tenantDb(user.organisationId);
  const after = await withAudit<MovableLead>(
    {
      actor: user,
      entity: "Lead",
      entityId: before.id,
      action: "UPDATE",
      before,
      after: (l: MovableLead) => ({ ...l, via }),
    },
    () => db.lead.update({ where: { id: before.id }, data, select: MOVE_FIELDS }),
  );
  if (after.status !== before.status) {
    await fireLeadEvent(user.organisationId, "LEAD_STATUS_CHANGED", after.id);
  }
  if (after.ownerId !== before.ownerId) {
    await alertLeadOwner(user.organisationId, {
      leadId: after.id,
      reason: "ASSIGNED",
      actorId: user.id,
      bell: true,
    });
  }
  return after;
}

/**
 * Moves a lead to another status from the list or the board: New, Contacted, Qualified, Nurture
 * (with a revisit date and, optionally, why) or Disqualified (with a reason). Contacted and
 * Qualified stamp the first reply when there was none; an unowned lead a rep moves becomes
 * theirs. A move to where the lead already is changes nothing.
 */
export async function moveLead(
  user: SessionUser,
  leadId: string,
  raw: unknown,
  now: Date = new Date(),
): Promise<MovableLead> {
  const before = await movableLead(user, leadId);
  const move = parseLeadMove(raw, now);
  if (move.status === before.status) return before;
  const data = planLeadMove(before, move, now);
  const ownerId = resolveLeadOwner(user, before.ownerId, undefined);
  return saveQuickChange(
    user,
    before,
    ownerId === before.ownerId ? data : { ...data, ownerId },
  );
}

/**
 * Gives a lead an owner, or sends it back to the pool (blank). Managers and admins may give it to
 * anyone in their reach; a rep may only pick up an unassigned lead for themselves.
 */
export async function assignLead(
  user: SessionUser,
  leadId: string,
  raw: unknown,
): Promise<MovableLead> {
  const db = tenantDb(user.organisationId);
  const before = await movableLead(user, leadId);
  const { ownerId: requested } = parseInput(leadAssignSchema, raw);
  const ownerId = resolveLeadOwner(user, before.ownerId, requested);
  if (ownerId !== requested) {
    throw new AppError("FORBIDDEN", "Only a manager can give a lead to someone else.");
  }
  if (ownerId === before.ownerId) return before;
  await assertCanOwnLead(db, ownerId);
  return saveQuickChange(user, before, { ownerId });
}

/**
 * The bulk bar: assign the ticked leads to the user, or mark the new ones as contacted. Each lead
 * is checked on its own: one already that way is left as it is, and one the user cannot change
 * (someone else's, closed, or gone since the list loaded) is skipped. Returns the ids that
 * changed, which Undo takes back.
 */
export async function bulkLeads(
  user: SessionUser,
  raw: unknown,
  now: Date = new Date(),
): Promise<{ changed: string[]; unchanged: number; skipped: number }> {
  assertCan(user, "records.edit");
  const { ids, action } = parseInput(leadBulkSchema, raw);
  const changed: string[] = [];
  let unchanged = 0;
  let skipped = 0;
  for (const id of new Set(ids)) {
    try {
      const before = await movableLead(user, id);
      const already = action === "assign_me" ? before.ownerId === user.id : before.status !== "NEW";
      if (already) {
        unchanged += 1;
        continue;
      }
      if (action === "assign_me") await assignLead(user, id, { ownerId: user.id });
      else await moveLead(user, id, { status: "CONTACTED" }, now);
      changed.push(id);
    } catch (err) {
      if (!(err instanceof AppError) || err.code === "VALIDATION") throw err;
      skipped += 1;
    }
  }
  return { changed, unchanged, skipped };
}

/**
 * Undo for quick changes: puts each lead back as it was before the user's last quick change to
 * it, if that change was in the last few minutes and nothing has changed the lead since.
 * Returns the ids put back.
 */
export async function undoLeadChanges(
  user: SessionUser,
  raw: unknown,
  now: Date = new Date(),
): Promise<{ undone: string[] }> {
  const db = tenantDb(user.organisationId);
  assertCan(user, "records.edit");
  const ids = parseInput(z.object({ ids: leadIdsSchema }), raw).ids;
  const since = new Date(now.getTime() - LEAD_UNDO_MINUTES * 60_000);
  const undone: string[] = [];
  for (const id of new Set(ids)) {
    const last = await db.auditLog.findFirst({
      where: { entity: "Lead", entityId: id },
      orderBy: [{ at: "desc" }, { id: "desc" }],
      select: { actorId: true, at: true, before: true, after: true },
    });
    if (!last || last.actorId !== user.id || last.at < since) continue;
    let current: MovableLead;
    try {
      current = await movableLead(user, id);
    } catch (err) {
      if (err instanceof AppError) continue;
      throw err;
    }
    const data = planLeadUndo(current, last.before, last.after);
    if (!data) continue;
    // The owner it had may have left the organisation since: then it stays where it is.
    if (data.ownerId != null && data.ownerId !== current.ownerId) {
      const stillHere = await assertCanOwnLead(db, data.ownerId).then(
        () => true,
        () => false,
      );
      if (!stillHere) continue;
    }
    await saveQuickChange(user, current, data, "undo");
    undone.push(id);
  }
  return { undone };
}

// ---------- Opportunities (E1-03) ----------

const OPP_FIELDS = {
  id: true,
  accountId: true,
  name: true,
  productCodes: true,
  amount: true,
  stage: true,
  closeDate: true,
  ownerId: true,
  competitorPresent: true,
  budgetConfirmed: true,
  weightedValue: true,
  lastActivityAt: true,
  wonAt: true,
  lostReason: true,
  customFields: true,
} as const;

type SavedOpportunity = Prisma.OpportunityGetPayload<{ select: typeof OPP_FIELDS }>;

function findOpportunity(user: SessionUser, id: string): Promise<SavedOpportunity | null> {
  const db = tenantDb(user.organisationId);
  return db.opportunity.findFirst({
    where: { id, ...opportunityReadFilter(user) },
    select: OPP_FIELDS,
  });
}

async function editableOpportunity(user: SessionUser, id: string) {
  const before = await findOpportunity(user, id);
  if (!before) throw new AppError("NOT_FOUND", "That deal isn't available.");
  if (!canEditOpportunity(user, before)) {
    throw new AppError("FORBIDDEN", "Only the deal's owner or a manager can change it.");
  }
  return before;
}

async function assertAccountVisible(user: SessionUser, accountId: string) {
  const db = tenantDb(user.organisationId);
  const account = await db.account.findFirst({
    where: { AND: [accountReadFilter(user), { id: accountId }] },
    select: { id: true },
  });
  if (!account) throw new AppError("NOT_FOUND", "That account isn't available.");
}

/** Tells the account's owner when someone else opens a deal on it. */
async function notifyAccountOwner(
  user: SessionUser,
  deal: { id: string; name: string },
  accountId: string,
) {
  const db = tenantDb(user.organisationId);
  const account = await db.account.findUnique({
    where: { id: accountId },
    select: { name: true, ownerId: true },
  });
  if (account)
    await createNotification(user.organisationId, accountDealCreated(deal, account, user), user.id);
}

/** A deal is handed only to an active member of the organisation. */
async function assertCanOwnDeal(db: TenantClient, ownerId: string) {
  const owner = await db.user.findFirst({
    where: {
      id: ownerId,
      memberships: { some: { organisationId: db.organisationId, active: true } },
    },
    select: { id: true },
  });
  if (!owner) {
    throw new AppError("VALIDATION", "Pick an active user to own the deal.", {
      ownerId: "Pick an active user to own the deal.",
    });
  }
}

/**
 * The typed amount (main unit) as integer minor units of the organisation's currency (E12-16):
 * 250,000.50 kwacha is 25,000,050 ngwee; 250,000 yen is 250,000.
 */
async function inMinorUnits<T extends { amount: number }>(
  organisationId: string,
  data: T,
): Promise<T> {
  // E21-02: a count stays whole; money becomes minor units.
  return {
    ...data,
    amount: valueToStored(data.amount, await getOrganisationLocale(organisationId)),
  };
}

export async function createOpportunity(user: SessionUser, raw: unknown) {
  const db = tenantDb(user.organisationId);
  assertCan(user, "records.edit");
  // A new deal is always the creator's: the ownerId below overrides any in the input.
  const data = await inMinorUnits(
    user.organisationId,
    withoutCustom(parseInput(opportunityInputSchema, raw)),
  );
  await assertAccountVisible(user, data.accountId);
  // A new deal starts in the first open stage of the main pipeline, unless a stage was picked:
  // the stage names the pipeline the deal runs in (E22-05).
  const stages = await getStageConfig(db);
  const stage = data.stage ?? firstOpenStage(stages);
  assertStageInUse(stages, stage, { open: true });
  const pipelineKey = pipelineOfStage(stages, stage) ?? MAIN_PIPELINE;
  const custom = customFieldsData(await customValuesFor(db, "OPPORTUNITY", raw));
  const saved = await withAudit<SavedOpportunity>(
    {
      actor: user,
      entity: "Opportunity",
      entityId: (o) => o.id,
      action: "CREATE",
      after: (o: SavedOpportunity) => o,
    },
    () =>
      db.$transaction(async (tx) => {
        const created = await tx.opportunity.create({
          data: {
            ...data,
            ...custom,
            stage,
            pipelineKey,
            ownerId: user.id,
            weightedValue: provisionalWeightedValue(data.amount, stage, stages),
          },
          select: OPP_FIELDS,
        });
        // E17-02: the deal's first stage, in the same transaction as the deal.
        await recordStageChange(tx, {
          opportunityId: created.id,
          fromStage: null,
          toStage: stage,
          byId: user.id,
        });
        return created as SavedOpportunity;
      }),
  );
  // E4-02: the engine scores the new deal and replaces the stand-in weighted value.
  await recomputeOpportunity(db, saved.id);
  await notifyAccountOwner(user, saved, saved.accountId);
  await emitWebhookEvent(user.organisationId, "deal.created", { kind: "deal", id: saved.id });
  return saved;
}

export async function updateOpportunity(user: SessionUser, id: string, raw: unknown) {
  const db = tenantDb(user.organisationId);
  assertCan(user, "records.edit");
  const before = await editableOpportunity(user, id);
  const { ownerId: requested, ...data } = await inMinorUnits(
    user.organisationId,
    withoutCustom(parseInput(opportunityInputSchema, raw)),
  );
  if (data.accountId !== before.accountId) await assertAccountVisible(user, data.accountId);
  // Managers and admins may hand the deal on; a rep's request is ignored.
  const ownerId = resolveDealOwner(user, before.ownerId, requested);
  const reassigned = ownerId !== before.ownerId;
  const stages = await getStageConfig(db);
  if (reassigned) await assertCanOwnDeal(db, ownerId);
  const custom = customFieldsData(
    await customValuesFor(db, "OPPORTUNITY", raw, before.customFields),
  );
  const saved = await withAudit<SavedOpportunity>(
    {
      actor: user,
      entity: "Opportunity",
      entityId: id,
      action: "UPDATE",
      before,
      after: (o: SavedOpportunity) => o,
    },
    () =>
      db.opportunity.update({
        where: { id },
        data: {
          ...data,
          ...custom,
          ownerId,
          stage: undefined, // the stage moves only through changeOpportunityStage
          weightedValue: provisionalWeightedValue(data.amount, before.stage, stages),
        },
        select: OPP_FIELDS,
      }),
  );
  await recomputeOpportunity(db, id);
  // The new owner hears it as an assignment, not also as an edit.
  await createNotification(
    user.organisationId,
    reassigned ? dealAssigned(saved, user) : dealUpdated(saved, user),
    user.id,
  );
  return saved;
}

/**
 * Moves a deal; every move counts as activity (lastActivityAt) and is audited. A move to won
 * pushes the order to the ERP once (E9-05), after the move is saved: an ERP failure is logged
 * in IntegrationLog and never undoes or blocks the move. `opts.integrations` is for tests.
 */
export async function changeOpportunityStage(
  user: SessionUser,
  id: string,
  raw: unknown,
  opts: { integrations?: IntegrationDeps } = {},
) {
  const db = tenantDb(user.organisationId);
  assertCan(user, "records.edit");
  const before = await editableOpportunity(user, id);
  const change = parseInput(stageChangeSchema, raw);
  // Already there (a double click, or a second tab): nothing changes, so nothing is written.
  // Closed lost is the exception: marking it again may change the reason.
  if (change.stage === before.stage && change.stage !== LOST_STAGE) return before;
  const stages = await getStageConfig(db);
  assertStageInUse(stages, change.stage);
  const movedTo = pipelineOfStage(stages, change.stage);
  // E15-07: a deal lost to a competitor names it, and the competitor is named on the deal too.
  const lostTo =
    change.stage === LOST_STAGE && change.lostReason === "Chose a competitor"
      ? (change.lostToCompetitorId ?? null)
      : null;
  if (
    lostTo &&
    !(await db.competitor.findUnique({ where: { id: lostTo }, select: { id: true } }))
  ) {
    const message = "Pick a competitor from the list.";
    throw new AppError("VALIDATION", message, { lostToCompetitorId: message });
  }
  const now = new Date();
  const saved = await withAudit<SavedOpportunity>(
    {
      actor: user,
      entity: "Opportunity",
      entityId: id,
      action: "UPDATE",
      before,
      after: (o: SavedOpportunity) => o,
    },
    () =>
      db.$transaction(async (tx) => {
        const moved = await tx.opportunity.update({
          where: { id },
          data: {
            stage: change.stage,
            // E22-05: an open stage names its pipeline; won and lost keep the deal's own.
            ...(movedTo ? { pipelineKey: movedTo } : {}),
            lastActivityAt: now,
            weightedValue: provisionalWeightedValue(before.amount, change.stage, stages),
            ...closeFields(change, now),
            lostToCompetitorId: lostTo,
            ...(lostTo
              ? {
                  competitorPresent: true,
                  competitors: {
                    connectOrCreate: {
                      where: {
                        opportunityId_competitorId: { opportunityId: id, competitorId: lostTo },
                      },
                      create: { competitorId: lostTo },
                    },
                  },
                }
              : {}),
          },
          select: OPP_FIELDS,
        });
        // E17-02: a move to the same stage (lost again, a new reason) is not a stage change.
        if (change.stage !== before.stage) {
          await recordStageChange(tx, {
            opportunityId: id,
            fromStage: before.stage,
            toStage: change.stage,
            byId: user.id,
            at: now,
          });
        }
        return moved as SavedOpportunity;
      }),
  );
  await recomputeOpportunity(db, id, { now, stages });
  await createNotification(
    user.organisationId,
    dealStageChanged(saved, before.stage, saved.stage, user, stages),
    user.id,
  );
  if (change.stage === WON_STAGE) {
    await pushWonOrder(db, id, opts.integrations);
    // E18-06: the win goes to the team's chat channel, when they chose that.
    await postChatAlert(user.organisationId, { type: "deal.won", dealId: id }, opts.integrations);
    // E19-04: the won deal's handover, once. It never undoes or blocks the win.
    await startHandover(db, id, user, now).catch(() => null);
  }
  await fireDealStageChanged(user.organisationId, id, { integrations: opts.integrations });
  if (saved.stage !== before.stage) {
    for (const type of stageEvents(saved.stage)) {
      await emitWebhookEvent(
        user.organisationId,
        type,
        { kind: "deal", id },
        { fromStage: before.stage, toStage: saved.stage },
      );
    }
  }
  return saved;
}

// ---------- Activities (E1-06) ----------

/**
 * Logs a note, call or meeting on a deal as an EngagementEvent on the deal and its account, so
 * it shows in both timelines. Moves the deal's last activity forward (never back).
 */
export async function logActivity(user: SessionUser, opportunityId: string, raw: unknown) {
  const db = tenantDb(user.organisationId);
  assertCan(user, "records.edit");
  const opp = await editableOpportunity(user, opportunityId);
  const data = parseInput(activityInputSchema, raw);
  if (data.contactId) {
    const contact = await db.contact.findFirst({
      where: { id: data.contactId, accountId: opp.accountId },
      select: { id: true },
    });
    if (!contact) {
      throw new AppError("VALIDATION", "Pick someone at this account.", {
        contactId: "Pick someone at this account.",
      });
    }
  }
  const occurredAt = data.occurredAt ?? new Date();
  return withAudit(
    {
      actor: user,
      entity: "EngagementEvent",
      entityId: (e: { id: string }) => e.id,
      action: "CREATE",
      after: (e: Record<string, unknown>) => e,
    },
    () =>
      db.$transaction(async (tx) => {
        const event = await tx.engagementEvent.create({
          data: {
            accountId: opp.accountId,
            opportunityId,
            type: data.type,
            title: data.title,
            body: data.body,
            contactId: data.contactId,
            occurredAt,
            createdById: user.id,
          },
        });
        if (occurredAt > opp.lastActivityAt) {
          await tx.opportunity.update({
            where: { id: opportunityId },
            data: { lastActivityAt: occurredAt },
          });
        }
        // E4-02: a meeting adds engagement points; this also rescores the account's open deals.
        await recomputeAccountEngagementScore(tx, opp.accountId);
        await recomputeOpportunity(tx, opportunityId);
        return event;
      }),
  );
}

// ---------- Lead convert (E1-02) ----------

/**
 * Lead -> account + contact + Qualify deal, in one transaction (UX flow 1). The account is an
 * existing one the user can see, or a new one named after the lead. The lead's contact is added
 * unless the account already has someone with that email. The lead becomes CONVERTED and points
 * at both. Audited as an update of the lead.
 */
export async function convertLead(user: SessionUser, leadId: string, raw: unknown) {
  const db = tenantDb(user.organisationId);
  assertCan(user, "records.edit");
  const before = await db.lead.findFirst({
    where: { AND: [await leadReadFilter(user), { id: leadId }] },
    select: LEAD_FIELDS,
  });
  if (!before) throw new AppError("NOT_FOUND", "That lead isn't available.");
  if (before.status === "CONVERTED") {
    throw new AppError("CONFLICT", "This lead has been converted already.");
  }
  if (before.status === "SUGGESTED" || before.status === "REJECTED") {
    throw new AppError("CONFLICT", "Accept the suggested lead before converting it.");
  }
  if (!canEditLead(user, { ownerId: before.ownerId })) {
    throw new AppError("FORBIDDEN", "Only the lead's owner or a manager can convert it.");
  }
  const parsed = await inMinorUnits(user.organisationId, parseInput(convertLeadSchema, raw));
  // A renewal, expansion or win-back lead converts onto its own account without asking (E13-03).
  const onAccount = accountForConvert(
    await db.lead.findUniqueOrThrow({
      where: { id: leadId },
      select: { kind: true, accountId: true },
    }),
  );
  const data = onAccount ? { ...parsed, accountId: onAccount, sector: null } : parsed;
  if (data.accountId) {
    await assertAccountVisible(user, data.accountId);
  } else if (!data.sector && !before.sector) {
    throw new AppError("VALIDATION", "Pick a sector for the new account.", {
      sector: "Pick a sector for the new account.",
    });
  } else if (data.sector) {
    // The lead's own sector may be archived; a newly picked one must be in use.
    await assertSectorOffered(db, data.sector, { current: before.sector });
  }

  // E21-01: an organisation that serves people turns the lead into a person.
  const { serves } = await organisationIndustryRow(user.organisationId);
  const newKind = kindForConvert(serves, before.company, before.contactName);
  type Converted = SavedLead & { convertedAccountId: string; convertedOpportunityId: string };
  const stages = await getStageConfig(db);
  const startStage = firstOpenStage(stages);
  const saved = await withAudit<Converted>(
    {
      actor: user,
      entity: "Lead",
      entityId: leadId,
      action: "UPDATE",
      before,
      after: (l: Converted) => l,
    },
    () =>
      db.$transaction(async (tx) => {
        const accountId =
          data.accountId ??
          (
            await tx.account.create({
              data: {
                kind: newKind,
                name: newKind === "PERSON" ? before.contactName.trim() : before.company,
                sector: data.sector ?? before.sector!,
                ownerId: user.id,
              },
              select: { id: true },
            })
          ).id;
        const sameEmail = before.email
          ? await tx.contact.findFirst({
              where: { accountId, email: { equals: before.email, mode: "insensitive" } },
              select: { id: true },
            })
          : null;
        const contactId =
          sameEmail?.id ??
          (
            await tx.contact.create({
              data: {
                accountId,
                ...splitContactName(before.contactName),
                email: before.email,
                phone: before.phone,
              },
              select: { id: true },
            })
          ).id;
        // E17-06: their website visits follow them from the lead to the contact.
        await tx.webVisitor.updateMany({
          where: { leadId },
          data: { leadId: null, contactId },
        });
        const opp = await tx.opportunity.create({
          data: {
            accountId,
            name: data.name,
            amount: data.amount,
            closeDate: data.closeDate,
            productCodes: data.productCodes,
            stage: startStage,
            ownerId: user.id,
            weightedValue: provisionalWeightedValue(data.amount, startStage, stages),
          },
          select: { id: true },
        });
        await recordStageChange(tx, {
          opportunityId: opp.id,
          fromStage: null,
          toStage: startStage,
          byId: user.id,
        });
        // E15-06: the lead's files move to the account.
        await moveLeadFiles(tx, leadId, accountId);
        return tx.lead.update({
          where: { id: leadId },
          data: {
            status: "CONVERTED",
            ownerId: before.ownerId ?? user.id,
            convertedAccountId: accountId,
            convertedOpportunityId: opp.id,
          },
          select: { ...LEAD_FIELDS, convertedAccountId: true, convertedOpportunityId: true },
        }) as Promise<Converted>;
      }),
  );
  // A new account starts at the column default; store its real health (E2-06) before scoring.
  await rollUpAccountHealth(db, { accountIds: [saved.convertedAccountId] });
  await recomputeOpportunity(db, saved.convertedOpportunityId);
  await createNotification(
    user.organisationId,
    leadConverted(
      { company: before.company, ownerId: before.ownerId },
      saved.convertedOpportunityId,
      user,
    ),
    user.id,
  );
  if (data.accountId) {
    await notifyAccountOwner(
      user,
      { id: saved.convertedOpportunityId, name: data.name },
      saved.convertedAccountId,
    );
  }
  await emitWebhookEvent(user.organisationId, "lead.converted", { kind: "lead", id: leadId });
  await emitWebhookEvent(user.organisationId, "deal.created", {
    kind: "deal",
    id: saved.convertedOpportunityId,
  });
  return { accountId: saved.convertedAccountId, opportunityId: saved.convertedOpportunityId };
}

// ---------- Pipeline stages (ADR-005, E12-17) ----------

/**
 * A deal can only be put in a stage of its own organisation's list; a new deal only in an open
 * one. (The foreign key refuses anything else too; this gives the message.)
 */
function assertStageInUse(
  stages: StageConfig,
  stage: StageKey,
  opts: { open?: boolean } = {},
): void {
  if (!hasStage(stages, stage) || (opts.open && !isOpenStage(stage))) {
    const message = opts.open ? "Pick an open stage." : "Pick a stage your pipeline uses.";
    throw new AppError("VALIDATION", "Your pipeline does not have that stage.", {
      stage: message,
    });
  }
}

/**
 * Saves one pipeline's stages (ADMIN only; the main pipeline unless another is named): its open
 * stages in order, with their names and win probabilities, and what it calls won and lost. A new
 * row gets a key from its name; a stage left out is deleted, which is refused while any deal is
 * in it. Every open deal is rescored afterwards, because the probabilities feed the score.
 * Audited. Returns that pipeline's stages as saved.
 */
export async function saveStageSettings(
  user: SessionUser,
  raw: unknown,
  pipelineKey: string = MAIN_PIPELINE,
): Promise<StageConfig> {
  const db = tenantDb(user.organisationId);
  assertCan(user, "admin.manage");
  const rows = parseInput(stageSettingsSchema, raw);
  const [all, held, pipelines] = await Promise.all([
    getStageConfig(db),
    getStageDealCounts(db),
    getPipelines(db),
  ]);
  const pipeline = pipelines.find((p) => p.key === pipelineKey);
  if (!pipeline) throw new AppError("NOT_FOUND", "That pipeline isn't available.");
  const main = pipeline.key === MAIN_PIPELINE;
  const before = stagesOfPipeline(all, pipeline.key, pipeline);
  const check = planStageSave(
    before,
    held,
    rows,
    all.map((s) => s.stage),
  );
  if (!check.ok) throw new AppError("CONFLICT", check.message, check.fields);
  const { keep, remove } = check.plan;
  // Won and lost are one pair of rows for the whole organisation, named by the main pipeline.
  // Another pipeline keeps its own names for them, or none when they read the same.
  const mainName = (key: StageKey) => stageName(all, key);
  const ownName = (key: StageKey) => {
    const name = keep.find((s) => s.key === key)?.name ?? mainName(key);
    return name === mainName(key) ? null : name;
  };
  const names = main ? null : { wonName: ownName(WON_STAGE), lostName: ownName(LOST_STAGE) };

  const saved = await withAudit<StageConfig>(
    {
      actor: user,
      entity: "PipelineStage",
      entityId: main ? user.organisationId : `${user.organisationId}:${pipeline.key}`,
      action: "UPDATE",
      before,
      after: (c: StageConfig) => stagesOfPipeline(c, pipeline.key, names),
    },
    async () => {
      await db.$transaction(async (tx) => {
        // The foreign key from Opportunity refuses a stage a deal moved into meanwhile.
        if (remove.length) await tx.pipelineStage.deleteMany({ where: { key: { in: remove } } });
        for (const s of keep) {
          if (!main && !isOpenStage(s.key)) continue;
          const data = { name: s.name, probability: s.probability, order: s.order };
          await tx.pipelineStage.upsert({
            where: { organisationId_key: { organisationId: user.organisationId, key: s.key } },
            update: data,
            create: { key: s.key, pipelineKey: pipeline.key, ...data },
          });
        }
        if (!main) {
          await tx.pipeline.update({
            where: {
              organisationId_key: { organisationId: user.organisationId, key: pipeline.key },
            },
            data: names ?? {},
          });
        }
      });
      return getStageConfig(db);
    },
  );

  const open = await db.opportunity.findMany({
    where: { stage: OPEN_STAGE_FILTER },
    select: { id: true },
  });
  for (const deal of open) await recomputeOpportunity(db, deal.id, { stages: saved });
  return stagesOfPipeline(saved, pipeline.key, names);
}

// ---------- Pipelines (ADR-009, E22-05) ----------

async function findPipeline(db: TenantClient, key: string): Promise<PipelineDef> {
  const found = (await getPipelines(db)).find((p) => p.key === key);
  if (!found) throw new AppError("NOT_FOUND", "That pipeline isn't available.");
  return found;
}

function assertPipelineNameFree(
  pipelines: readonly PipelineDef[],
  name: string,
  selfKey?: string,
): void {
  if (pipelines.some((p) => p.key !== selfKey && p.name.toLowerCase() === name.toLowerCase())) {
    throw new AppError("CONFLICT", `You already have a pipeline called ${name}.`, {
      name: "Pick another name.",
    });
  }
}

/**
 * Adds a pipeline (ADMIN only, within the plan's limit) with a few starter stages, which its
 * admin then names in Settings. Stage keys stay unique across the organisation's pipelines.
 */
export async function createPipeline(user: SessionUser, raw: unknown): Promise<PipelineDef> {
  assertCan(user, "admin.manage");
  const { name } = parseInput(pipelineInputSchema, raw);
  const db = tenantDb(user.organisationId);
  const [pipelines, all, plan] = await Promise.all([
    getPipelines(db),
    getStageConfig(db),
    organisationPlan(user.organisationId).then((p) => p ?? "STARTER"),
  ]);
  const limit = pipelineLimit(plan);
  if (limit !== null && pipelines.length >= limit) {
    throw new AppError(
      "FORBIDDEN",
      `Your plan allows ${limit} ${limit === 1 ? "pipeline" : "pipelines"}. Delete one or move up a plan to add more.`,
    );
  }
  assertPipelineNameFree(pipelines, name);
  const key = pipelineKeyFromName(name, new Set(pipelines.map((p) => p.key)));
  const order = pipelines.reduce((m, p) => Math.max(m, p.order + 1), 1);
  const taken = new Set(all.map((s) => s.stage));
  const stages = STARTER_STAGES.map((s, i) => {
    const stageKey = stageKeyFromName(s.name, taken);
    taken.add(stageKey);
    return { key: stageKey, name: s.name, probability: s.probability, order: i + 1 };
  });
  return withAudit<PipelineDef>(
    {
      actor: user,
      entity: "Pipeline",
      entityId: (p) => p.key,
      action: "CREATE",
      after: (p: PipelineDef) => ({ ...p, stages: stages.map((s) => s.name) }),
    },
    () =>
      db.$transaction(async (tx) => {
        const created = await tx.pipeline.create({
          data: { key, name, order },
          select: { key: true, name: true, order: true, wonName: true, lostName: true },
        });
        for (const s of stages) {
          await tx.pipelineStage.create({ data: { ...s, pipelineKey: key } });
        }
        return created;
      }),
  );
}

/** Renames a pipeline. Its key, and so its stages and deals, stay as they are. */
export async function renamePipeline(
  user: SessionUser,
  key: string,
  raw: unknown,
): Promise<PipelineDef> {
  assertCan(user, "admin.manage");
  const { name } = parseInput(pipelineInputSchema, raw);
  const db = tenantDb(user.organisationId);
  const before = await findPipeline(db, key);
  assertPipelineNameFree(await getPipelines(db), name, key);
  return withAudit<PipelineDef>(
    {
      actor: user,
      entity: "Pipeline",
      entityId: key,
      action: "UPDATE",
      before: { name: before.name },
      after: (p: PipelineDef) => ({ name: p.name }),
    },
    () =>
      db.pipeline.update({
        where: { organisationId_key: { organisationId: user.organisationId, key } },
        data: { name },
        select: { key: true, name: true, order: true, wonName: true, lostName: true },
      }),
  );
}

/**
 * Deletes a pipeline and its stages. Never the main one, and never one that has held a deal:
 * open, won or lost, each deal keeps the pipeline it ran in.
 */
export async function deletePipeline(user: SessionUser, key: string): Promise<void> {
  assertCan(user, "admin.manage");
  const db = tenantDb(user.organisationId);
  const before = await findPipeline(db, key);
  if (key === MAIN_PIPELINE) {
    throw new AppError("CONFLICT", "Your main pipeline can be renamed but not deleted.");
  }
  const deals = await db.opportunity.count({ where: { pipelineKey: key } });
  if (deals > 0) {
    throw new AppError(
      "CONFLICT",
      `${before.name} has ${deals} ${deals === 1 ? "deal" : "deals"} in it or closed from it, so it cannot be deleted.`,
    );
  }
  await withAudit(
    { actor: user, entity: "Pipeline", entityId: key, action: "DELETE", before, after: null },
    () =>
      db.$transaction(async (tx) => {
        await tx.pipelineStage.deleteMany({ where: { pipelineKey: key } });
        await tx.pipeline.delete({
          where: { organisationId_key: { organisationId: user.organisationId, key } },
          select: { id: true },
        });
      }),
  );
}
