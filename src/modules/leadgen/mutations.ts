// leadgen module - review writes (E13-03): accept, reject and merge a suggested lead, and link
// or unlink a person's channel ids by hand. Each takes the signed-in user explicitly so it is
// tested against a real database; actions.ts wraps them. Order per AGENTS.md: role check ->
// zod parse -> withAudit. Everything goes through the organisation's tenant client (ADR-005).

import "server-only";

import type { Prisma } from "@prisma/client";

import { z } from "zod";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { organisationPlan } from "@/lib/organisation";
import { planIncludesLeadSource } from "@/lib/plans";
import { assertCan, assertRole } from "@/lib/rbac";
import { tenantDb, type TenantClient } from "@/lib/tenant-db";
import { parseInput } from "@/lib/validation";
import { alertLeadOwner } from "@/modules/leadalerts/mutations";
import { createNotification } from "@/modules/notifications/mutations";
import { leadAssigned } from "@/modules/notifications/service";
import { leadReadFilter } from "@/modules/pipeline/queries";
import { canEditLead } from "@/modules/pipeline/service";
import { appendNote } from "@/modules/pipeline/intake/service";

import { configErrors, configFields, configFromForm } from "./config-form";
import { ensureLeadSources, runSource, type RunnerDeps, type SourceRunResult } from "./runner";
import { normaliseIdentity, skipMessage, withoutMergeSuggestions } from "./service";
import { PROSPECTING_KEY } from "./sources/prospecting/config";
import { sourceDefinition } from "./sources/registry";
import { JOINABLE_STATUSES, saveEvidence } from "./store";
import {
  bulkReviewSchema,
  identitySchema,
  mergeLeadSchema,
  rejectLeadSchema,
  RESTORE_ROLES,
  sourceKeySchema,
  updateLeadSourceSchema,
  type BulkReviewResult,
} from "./types";

const REVIEW_FIELDS = {
  id: true,
  company: true,
  contactName: true,
  email: true,
  phone: true,
  status: true,
  notes: true,
  ownerId: true,
  rejectedReason: true,
  reviewedById: true,
  reviewedAt: true,
  enrichment: true,
  channel: true,
} as const;

type ReviewLead = Prisma.LeadGetPayload<{ select: typeof REVIEW_FIELDS }>;

const json = (v: unknown) => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;

/** A lead the user may see and change, or NOT_FOUND / FORBIDDEN. */
async function editableLead(
  db: TenantClient,
  user: SessionUser,
  leadId: string,
): Promise<ReviewLead> {
  const lead = await db.lead.findFirst({
    where: { AND: [await leadReadFilter(user), { id: leadId }] },
    select: REVIEW_FIELDS,
  });
  if (!lead) throw new AppError("NOT_FOUND", "That lead isn't available.");
  if (!canEditLead(user, lead)) {
    throw new AppError("FORBIDDEN", "Only the lead's owner or a manager can change it.");
  }
  return lead;
}

function assertSuggested(lead: ReviewLead) {
  if (lead.status !== "SUGGESTED") {
    throw new AppError("CONFLICT", "This lead is not waiting for review.");
  }
}

const auditUpdate = (user: SessionUser, before: ReviewLead) => ({
  actor: user,
  entity: "Lead",
  entityId: before.id,
  action: "UPDATE" as const,
  before,
  after: (l: unknown) => l,
});

/** A suggested lead becomes NEW: counted, listed and worked. A rep accepting a pool lead owns it. */
export async function acceptSuggestedLead(user: SessionUser, leadId: string) {
  const db = tenantDb(user.organisationId);
  assertCan(user, "records.edit");
  const before = await editableLead(db, user, leadId);
  assertSuggested(before);
  const now = new Date();
  const ownerId = before.ownerId ?? (user.role === "REP" ? user.id : null);
  const saved = await withAudit(auditUpdate(user, before), () =>
    db.lead.update({
      where: { id: leadId },
      data: {
        status: "NEW",
        reviewedById: user.id,
        reviewedAt: now,
        ownerId,
        ...(ownerId && ownerId !== before.ownerId && { assignedAt: now }),
      },
      select: REVIEW_FIELDS,
    }),
  );
  if (ownerId && ownerId !== user.id) {
    await createNotification(
      user.organisationId,
      leadAssigned({ id: leadId, company: before.company, ownerId }, before.channel),
      user.id,
    );
  }
  // E13-48: the owner's email alert for a lead that has just become theirs to work.
  await alertLeadOwner(user.organisationId, {
    leadId,
    reason: "NEW",
    actorId: user.id,
    bell: false,
  });
  return { id: saved.id, status: saved.status };
}

/** A suggested lead is turned down, with the reason kept (E13-44 counts the top reasons). */
export async function rejectSuggestedLead(user: SessionUser, leadId: string, raw: unknown) {
  const db = tenantDb(user.organisationId);
  assertCan(user, "records.edit");
  const before = await editableLead(db, user, leadId);
  assertSuggested(before);
  const { reason } = parseInput(rejectLeadSchema, raw);
  const saved = await withAudit(auditUpdate(user, before), () =>
    db.lead.update({
      where: { id: leadId },
      data: {
        status: "REJECTED",
        rejectedReason: reason,
        reviewedById: user.id,
        reviewedAt: new Date(),
      },
      select: REVIEW_FIELDS,
    }),
  );
  return { id: saved.id, status: saved.status };
}

/**
 * A rejected lead (by triage or by a person) is brought back as a new lead (E13-28). Its triage
 * label stays for the record; the rejection reason is cleared. Managers and admins only.
 */
export async function restoreRejectedLead(user: SessionUser, leadId: string) {
  assertRole(user, RESTORE_ROLES);
  const db = tenantDb(user.organisationId);
  const before = await editableLead(db, user, leadId);
  if (before.status !== "REJECTED") {
    throw new AppError("CONFLICT", "Only a rejected lead can be restored.");
  }
  const now = new Date();
  const saved = await withAudit(auditUpdate(user, before), () =>
    db.lead.update({
      where: { id: leadId },
      data: { status: "NEW", rejectedReason: null, reviewedById: user.id, reviewedAt: now },
      select: REVIEW_FIELDS,
    }),
  );
  if (before.ownerId && before.ownerId !== user.id) {
    await createNotification(
      user.organisationId,
      leadAssigned(
        { id: leadId, company: before.company, ownerId: before.ownerId },
        before.channel,
      ),
      user.id,
    );
  }
  // E13-48: the owner's email alert for a lead that has just become theirs to work.
  await alertLeadOwner(user.organisationId, {
    leadId,
    reason: "NEW",
    actorId: user.id,
    bell: false,
  });
  return { id: saved.id, status: saved.status };
}

/**
 * Bulk accept or reject from the review queue (E13-08): each lead goes through the single-lead
 * write above, so each is checked and audited on its own. A lead that cannot be reviewed (gone,
 * not the user's, already reviewed) is reported and does not stop the rest.
 */
export async function reviewSuggestedLeads(
  user: SessionUser,
  raw: unknown,
): Promise<BulkReviewResult> {
  assertCan(user, "records.edit");
  const input = parseInput(bulkReviewSchema, raw);
  const out: BulkReviewResult = { done: [], failed: [] };
  for (const id of [...new Set(input.ids)]) {
    try {
      if (input.action === "accept") await acceptSuggestedLead(user, id);
      else await rejectSuggestedLead(user, id, { reason: input.reason });
      out.done.push(id);
    } catch (err) {
      if (!(err instanceof AppError)) throw err;
      out.failed.push({ id, message: err.message });
    }
  }
  return out;
}

/**
 * A suggested (or look-alike open) lead is merged into another open lead: its evidence, messages
 * and channel ids move over, its note is added, and it is closed as REJECTED with the reason
 * "Merged". Both changes are audited. Never done without a person asking.
 */
export async function mergeSuggestedLead(user: SessionUser, leadId: string, raw: unknown) {
  const db = tenantDb(user.organisationId);
  assertCan(user, "records.edit");
  const { intoLeadId } = parseInput(mergeLeadSchema, raw);
  if (intoLeadId === leadId) {
    throw new AppError("VALIDATION", "Pick another lead to merge into.", {
      intoLeadId: "Pick another lead to merge into.",
    });
  }
  const from = await editableLead(db, user, leadId);
  const into = await editableLead(db, user, intoLeadId);
  const joinable = JOINABLE_STATUSES as readonly string[];
  if (!joinable.includes(from.status) || !joinable.includes(into.status)) {
    throw new AppError("CONFLICT", "Only open or suggested leads can be merged.");
  }
  const now = new Date();
  await withAudit(auditUpdate(user, into), () =>
    db.$transaction(async (tx) => {
      const evidence = await tx.leadEvidence.findMany({
        where: { leadId: from.id },
        orderBy: { capturedAt: "asc" },
      });
      await saveEvidence(tx, into.id, evidence, now);
      await tx.leadEvidence.deleteMany({ where: { leadId: from.id } });
      await tx.leadMessage.updateMany({ where: { leadId: from.id }, data: { leadId: into.id } });
      await tx.leadIdentity.updateMany({ where: { leadId: from.id }, data: { leadId: into.id } });
      return tx.lead.update({
        where: { id: into.id },
        data: {
          notes: from.notes ? appendNote(into.notes, from.notes) : into.notes,
          email: into.email ?? from.email,
          phone: into.phone ?? from.phone,
          enrichment: json(withoutMergeSuggestions(into.enrichment, [from.id])),
        },
        select: REVIEW_FIELDS,
      });
    }),
  );
  await withAudit(auditUpdate(user, from), () =>
    db.lead.update({
      where: { id: from.id },
      data: {
        status: "REJECTED",
        rejectedReason: `Merged into ${into.company}`,
        reviewedById: user.id,
        reviewedAt: now,
        enrichment: json(withoutMergeSuggestions(from.enrichment, [into.id])),
      },
      select: REVIEW_FIELDS,
    }),
  );
  return { id: into.id };
}

/**
 * Links a channel id to the lead by hand, so a later message on it joins this lead. An id that
 * already belongs to a contact or to another open lead is refused: merge the leads instead.
 */
export async function linkLeadIdentity(user: SessionUser, leadId: string, raw: unknown) {
  const db = tenantDb(user.organisationId);
  assertCan(user, "records.edit");
  const lead = await editableLead(db, user, leadId);
  const input = parseInput(identitySchema, raw);
  const value = normaliseIdentity(input.kind, input.value);
  if (!value) {
    throw new AppError("VALIDATION", "That id is not valid for its kind.", {
      value: "That id is not valid for its kind.",
    });
  }
  const existing = await db.leadIdentity.findFirst({
    where: { kind: input.kind, value },
    select: {
      id: true,
      leadId: true,
      contactId: true,
      kind: true,
      value: true,
      lead: { select: { status: true } },
    },
  });
  if (existing?.leadId === lead.id) return { id: existing.id, kind: existing.kind, value };
  if (existing?.contactId) {
    throw new AppError("CONFLICT", "That id belongs to a contact already.");
  }
  if (existing?.lead && (JOINABLE_STATUSES as readonly string[]).includes(existing.lead.status)) {
    throw new AppError("CONFLICT", "That id is on another open lead. Merge the two leads instead.");
  }
  const saved = await withAudit(
    {
      actor: user,
      entity: "LeadIdentity",
      entityId: (r: { id: string }) => r.id,
      action: existing ? ("UPDATE" as const) : ("CREATE" as const),
      before: existing ?? undefined,
      after: (r: unknown) => r,
    },
    () =>
      existing
        ? db.leadIdentity.update({
            where: { id: existing.id },
            data: { leadId: lead.id },
            select: { id: true, kind: true, value: true, leadId: true },
          })
        : db.leadIdentity.create({
            data: { kind: input.kind, value, leadId: lead.id },
            select: { id: true, kind: true, value: true, leadId: true },
          }),
  );
  return { id: saved.id, kind: saved.kind, value: saved.value };
}

/** Unlinks a channel id from the lead (a wrong match); a later message on it starts fresh. */
export async function unlinkLeadIdentity(user: SessionUser, leadId: string, identityId: string) {
  const db = tenantDb(user.organisationId);
  assertCan(user, "records.edit");
  const lead = await editableLead(db, user, leadId);
  const before = await db.leadIdentity.findFirst({
    where: { id: identityId, leadId: lead.id },
    select: { id: true, kind: true, value: true, leadId: true },
  });
  if (!before) throw new AppError("NOT_FOUND", "That id isn't on this lead.");
  await withAudit(
    {
      actor: user,
      entity: "LeadIdentity",
      entityId: before.id,
      action: "DELETE",
      before,
    },
    () => db.leadIdentity.delete({ where: { id: before.id } }),
  );
  return { id: before.id };
}

// ---------- Run a lead source now (E13-04) ----------

/**
 * POST /admin/lead-sources/{key}/run: an admin runs one source now, in their own organisation,
 * and gets the run's counts. ADMIN only; an unknown key is NOT_FOUND. Audited as an UPDATE of
 * the source, with the run's result. A source that may not run comes back SKIPPED with why.
 */
export async function runLeadSourceNow(
  user: SessionUser,
  raw: unknown,
  opts: { now?: Date; deps?: Partial<RunnerDeps> } = {},
): Promise<SourceRunResult> {
  assertCan(user, "admin.manage");
  const { key } = parseInput(sourceKeySchema, raw);
  const known = opts.deps?.definition ?? sourceDefinition;
  if (!known(key)) throw new AppError("NOT_FOUND", "There is no source with this key.");
  return withAudit<SourceRunResult>(
    {
      actor: user,
      entity: "LeadSource",
      entityId: key,
      action: "UPDATE",
      after: (r: SourceRunResult) => r,
    },
    () => runSource(user.organisationId, key, { actor: user, now: opts.now, deps: opts.deps }),
  );
}

// ---------- Settings, Lead sources (E13-09) ----------

const SOURCE_FIELDS = {
  id: true,
  key: true,
  enabled: true,
  intervalMinutes: true,
  threshold: true,
  config: true,
} as const;

/**
 * PATCH /admin/lead-sources/{key}: an admin turns a source on or off and sets its interval,
 * review threshold and settings, in their own organisation. ADMIN only; an unknown key is
 * NOT_FOUND. A source not built yet, or not in the plan, cannot be turned on. The settings are
 * checked by the source's own config schema, with an error per field (`config.<field>`). The
 * secret is never read or returned. Audited as an UPDATE of the source.
 */
export async function updateLeadSource(user: SessionUser, rawKey: unknown, raw: unknown) {
  assertCan(user, "admin.manage");
  const { key } = parseInput(sourceKeySchema, { key: rawKey });
  const def = sourceDefinition(key);
  if (!def) throw new AppError("NOT_FOUND", "There is no source with this key.");
  const input = parseInput(updateLeadSourceSchema, raw);
  const db = tenantDb(user.organisationId);

  if (input.enabled) {
    if (!def.built) throw new AppError("CONFLICT", "This source is not built yet.");
    const plan = await organisationPlan(user.organisationId);
    if (!plan || !planIncludesLeadSource(plan, def.plan)) {
      throw new AppError("FORBIDDEN", skipMessage("NEEDS_UPGRADE", def));
    }
  }
  if (def.mode === "webhook" && input.intervalMinutes !== undefined && input.intervalMinutes) {
    throw new AppError("VALIDATION", "A webhook source has no schedule.", {
      intervalMinutes: "A webhook source has no schedule.",
    });
  }

  let found = await db.leadSource.findFirst({ where: { key }, select: SOURCE_FIELDS });
  if (!found) {
    await ensureLeadSources(db);
    found = await db.leadSource.findFirst({ where: { key }, select: SOURCE_FIELDS });
  }
  if (!found) throw new AppError("NOT_FOUND", "There is no source with this key.");
  const before = found;

  let config: Prisma.InputJsonValue | undefined;
  if (input.config !== undefined) {
    const values = configFromForm(configFields(def.configSchema), input.config, before.config);
    const parsed = def.configSchema.safeParse(values);
    if (!parsed.success) {
      const fields = Object.fromEntries(
        Object.entries(configErrors(parsed.error)).map(([f, m]) => [`config.${f}`, m]),
      );
      throw new AppError("VALIDATION", "Check the highlighted settings.", fields);
    }
    config = json(parsed.data);
  }

  const saved = await withAudit(
    {
      actor: user,
      entity: "LeadSource",
      entityId: key,
      action: "UPDATE",
      before,
      after: (r: unknown) => r,
    },
    () =>
      db.leadSource.update({
        where: { id: before.id },
        data: {
          ...(input.enabled !== undefined && { enabled: input.enabled }),
          ...(input.intervalMinutes !== undefined && { intervalMinutes: input.intervalMinutes }),
          ...(input.threshold !== undefined && { threshold: input.threshold }),
          ...(config !== undefined && { config }),
          // A source switched back on starts with a clean slate, not its old failure.
          ...(input.enabled === true && !before.enabled && { lastStatus: null }),
        },
        select: SOURCE_FIELDS,
      }),
  );
  return {
    key: saved.key,
    enabled: saved.enabled,
    intervalMinutes: saved.intervalMinutes,
    threshold: saved.threshold,
    config: saved.config,
  };
}

// ---------- The AI prospector's "Search now" (E13-33) ----------

/** What "Search now" did: the leads it suggested, what it passed over, and the run. */
export type ProspectorRun = {
  /** New Suggested leads from this run. */
  found: number;
  /** Companies it found again (already suggested) or added to a lead it already had. */
  skipped: number;
  runId: string | null;
  status: SourceRunResult["status"];
  /** Why the run ended early, in words; null when it ran. */
  error: string | null;
};

const PROSPECTOR_ROLES = ["ADMIN", "MANAGER"] as const;
const runProspectorSchema = z.object({}).strict();

/**
 * Runs the AI prospector now for the user's organisation. ADMIN or MANAGER. Searching by hand
 * switches the source on, so it also runs on its schedule; a plan without the source is refused
 * with the plan it needs. The run itself never throws: a failure comes back as its status and
 * error. Audited as an UPDATE of the source, with the run's result.
 */
export async function runProspectorNow(
  user: SessionUser,
  raw: unknown = {},
  opts: { now?: Date; deps?: Partial<RunnerDeps> } = {},
): Promise<ProspectorRun> {
  assertRole(user, PROSPECTOR_ROLES);
  parseInput(runProspectorSchema, raw ?? {});
  const def = (opts.deps?.definition ?? sourceDefinition)(PROSPECTING_KEY);
  if (!def) throw new AppError("NOT_FOUND", "The AI prospector is not available.");
  const plan = await organisationPlan(user.organisationId);
  if (!plan || !planIncludesLeadSource(plan, def.plan)) {
    throw new AppError("FORBIDDEN", skipMessage("NEEDS_UPGRADE", def));
  }
  const db = tenantDb(user.organisationId);
  return withAudit<ProspectorRun>(
    {
      actor: user,
      entity: "LeadSource",
      entityId: PROSPECTING_KEY,
      action: "UPDATE",
      after: (r: ProspectorRun) => r,
    },
    async () => {
      await ensureLeadSources(db);
      await db.leadSource.updateMany({
        where: { key: PROSPECTING_KEY, enabled: false },
        data: { enabled: true },
      });
      const r = await runSource(user.organisationId, PROSPECTING_KEY, {
        actor: user,
        now: opts.now,
        deps: opts.deps,
      });
      return {
        found: r.suggested + r.created,
        skipped: r.duplicate + r.merged,
        runId: r.runId,
        status: r.status,
        error: r.error,
      };
    },
  );
}
