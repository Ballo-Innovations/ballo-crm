// privacy module - writes (E13-46). Each takes the signed-in user explicitly so it can be tested
// against a real database; actions.ts wraps them as server actions. Order per AGENTS.md: role
// check -> zod parse -> withAudit. The audit rows hold kinds and counts, never the values.

import "server-only";

import { Prisma } from "@prisma/client";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { assertCan } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";
import { parseInput } from "@/lib/validation";
import { leadRetentionOf, storeLeadRetention } from "@/lib/organisation";

import { ERASED_SUBJECT, requestDueAt } from "./requests";
import { normaliseDnc, parseDncImport, readRetention, retentionCutoffs } from "./service";
import {
  completeRequestSchema,
  dataRequestSchema,
  refuseRequestSchema,
  DNC_ORIGIN,
  dncIdSchema,
  dncImportSchema,
  dncInputSchema,
  retentionSchema,
  type DncRow,
  type ImportResult,
  type RetentionOverrides,
  type RetentionResult,
} from "./types";

const ROW = {
  id: true,
  kind: true,
  value: true,
  reason: true,
  origin: true,
  createdAt: true,
} as const;

/** Adds one entry (ADMIN only). The same entry twice is a CONFLICT, with a plain message. */
export async function addDoNotContact(actor: SessionUser, raw: unknown): Promise<DncRow> {
  assertCan(actor, "admin.manage");
  const input = parseInput(dncInputSchema, raw);
  const value = normaliseDnc(input.kind, input.value);
  if (!value) {
    throw new AppError("VALIDATION", "Check the value.", {
      value: "This is not a valid value for its kind.",
    });
  }
  const db = tenantDb(actor.organisationId);
  if (
    await db.doNotContact.findFirst({ where: { kind: input.kind, value }, select: { id: true } })
  ) {
    throw new AppError("CONFLICT", "That entry is already on the list.");
  }
  return withAudit(
    {
      actor,
      entity: "DoNotContact",
      entityId: (r: DncRow) => r.id,
      action: "CREATE",
      after: (r: DncRow) => ({ kind: r.kind, origin: r.origin }),
    },
    () =>
      db.doNotContact.create({
        data: {
          kind: input.kind,
          value,
          reason: input.reason,
          origin: DNC_ORIGIN.manual,
          createdById: actor.id,
        },
        select: ROW,
      }),
  );
}

/** Imports a pasted list or CSV (ADMIN only). Entries already listed are skipped and counted. */
export async function importDoNotContact(actor: SessionUser, raw: unknown): Promise<ImportResult> {
  assertCan(actor, "admin.manage");
  const { text } = parseInput(dncImportSchema, raw);
  const { entries, problems } = parseDncImport(text);
  const db = tenantDb(actor.organisationId);
  const added = await withAudit(
    {
      actor,
      entity: "DoNotContact",
      entityId: "import",
      action: "CREATE",
      after: (n: number) => ({ added: n, read: entries.length, problems: problems.length }),
    },
    async () =>
      entries.length
        ? (
            await db.doNotContact.createMany({
              data: entries.map((e) => ({
                kind: e.kind,
                value: e.value,
                reason: e.reason,
                origin: DNC_ORIGIN.import,
                createdById: actor.id,
              })),
              skipDuplicates: true,
            })
          ).count
        : 0,
  );
  return { added, alreadyListed: entries.length - added, problems };
}

/** Removes one entry (ADMIN only): the person may be contacted again. */
export async function removeDoNotContact(actor: SessionUser, raw: unknown): Promise<void> {
  assertCan(actor, "admin.manage");
  const { id } = parseInput(dncIdSchema, raw);
  const db = tenantDb(actor.organisationId);
  const before = await db.doNotContact.findFirst({ where: { id }, select: ROW });
  if (!before) throw new AppError("NOT_FOUND", "That entry is not on the list.");
  await withAudit(
    {
      actor,
      entity: "DoNotContact",
      entityId: id,
      action: "DELETE",
      before: { kind: before.kind, origin: before.origin },
    },
    () => db.doNotContact.delete({ where: { id } }),
  );
}

/** Sets the organisation's retention periods (ADMIN only), each within the table's limits. */
export async function setRetention(actor: SessionUser, raw: unknown): Promise<RetentionOverrides> {
  assertCan(actor, "admin.manage");
  const input = parseInput(retentionSchema, raw);
  const current = { leadRetention: await leadRetentionOf(actor.organisationId) };
  return withAudit(
    {
      actor,
      entity: "Organisation",
      entityId: actor.organisationId,
      action: "UPDATE",
      before: { leadRetention: readRetention(current.leadRetention) },
      after: (r: RetentionOverrides) => ({ leadRetention: r }),
    },
    async () => {
      await storeLeadRetention(actor.organisationId, input);
      return input;
    },
  );
}

/** Adapters whose log rows hold what was fetched or searched (E13-07). */
const PAGE_LOG_ADAPTERS = ["WEB", "SEARCH"];

/**
 * Deletes lead data past its period (spec section 9), for one organisation, from the nightly
 * job: rejected leads (with their messages and evidence), messages of rejected leads, raw intake
 * payloads, and fetched page text. A second run the same day finds nothing more. A rejected
 * lead's raw payload goes with the lead: clearing it alone would reset the lead's clock.
 */
export async function applyRetention(
  organisationId: string,
  now: Date = new Date(),
): Promise<RetentionResult> {
  const db = tenantDb(organisationId);
  const org = { leadRetention: await leadRetentionOf(organisationId) };
  const cut = retentionCutoffs(now, readRetention(org.leadRetention));
  return withAudit<RetentionResult>(
    {
      actor: null,
      organisationId,
      entity: "Job",
      entityId: "lead-retention",
      action: "DELETE",
      after: (r: RetentionResult) => r,
    },
    async () => {
      const messages = await db.leadMessage.deleteMany({
        where: { lead: { status: "REJECTED" }, sentAt: { lt: cut.REJECTED_MESSAGES } },
      });
      const leads = await db.lead.deleteMany({
        where: { status: "REJECTED", updatedAt: { lt: cut.REJECTED_LEADS } },
      });
      const raw = await db.lead.updateMany({
        where: {
          status: { not: "REJECTED" },
          createdAt: { lt: cut.RAW_INTAKE },
          intake: { not: Prisma.DbNull },
        },
        data: { intake: Prisma.DbNull },
      });
      const pages = await db.integrationLog.deleteMany({
        where: { adapter: { in: PAGE_LOG_ADAPTERS }, at: { lt: cut.PAGE_TEXT } },
      });
      return {
        REJECTED_LEADS: leads.count,
        REJECTED_MESSAGES: messages.count,
        RAW_INTAKE: raw.count,
        PAGE_TEXT: pages.count,
        ranAt: now.toISOString(),
      };
    },
  );
}

// ---------- Data protection requests (E21-22) ----------

const REQUEST = {
  id: true,
  kind: true,
  status: true,
  accountId: true,
  subject: true,
  receivedAt: true,
  dueAt: true,
  completedAt: true,
  outcome: true,
} as const;
export type DataRequestRecord = Prisma.DataRequestGetPayload<{ select: typeof REQUEST }>;

// The audit rows say what kind of request and where it stands, never who asked.
const auditedRequest = (r: DataRequestRecord) => ({
  kind: r.kind,
  status: r.status,
  accountId: r.accountId,
  dueAt: r.dueAt.toISOString(),
});

/**
 * Logs a request a person made for a copy of their data or to be erased (ADMIN only). It is
 * due 30 days after the day it arrived. Logging does nothing to the data itself.
 */
export async function logDataRequest(
  actor: SessionUser,
  raw: unknown,
  now: Date = new Date(),
): Promise<DataRequestRecord> {
  assertCan(actor, "admin.manage");
  const input = parseInput(dataRequestSchema, raw);
  if (input.receivedOn.getTime() > now.getTime()) {
    throw new AppError("VALIDATION", "A request cannot arrive in the future.", {
      receivedOn: "Pick today or an earlier day.",
    });
  }
  const db = tenantDb(actor.organisationId);
  if (input.accountId) {
    const account = await db.account.findFirst({
      where: { id: input.accountId },
      select: { id: true },
    });
    if (!account) {
      throw new AppError("VALIDATION", "That record isn't available.", {
        accountId: "Pick a record from the list.",
      });
    }
  }
  return withAudit<DataRequestRecord>(
    {
      actor,
      entity: "DataRequest",
      entityId: (r) => r.id,
      action: "CREATE",
      after: auditedRequest,
    },
    () =>
      db.dataRequest.create({
        data: {
          kind: input.kind,
          accountId: input.accountId,
          subject: input.subject,
          receivedAt: input.receivedOn,
          dueAt: requestDueAt(input.receivedOn),
          createdById: actor.id,
        },
        select: REQUEST,
      }),
  );
}

async function openRequest(actor: SessionUser, id: string): Promise<DataRequestRecord> {
  const request = await tenantDb(actor.organisationId).dataRequest.findFirst({
    where: { id },
    select: REQUEST,
  });
  if (!request) throw new AppError("NOT_FOUND", "That request isn't available.");
  if (request.status !== "OPEN") {
    throw new AppError("CONFLICT", "This request is already closed.");
  }
  return request;
}

/**
 * Closes a request as done (ADMIN only). An erase request about an account erases it here
 * (`erase` is `eraseAccount`, passed in so this module does not depend on cims), and the log
 * then no longer says who asked. A copy request is closed once the admin has sent the export.
 */
export async function completeDataRequest(
  actor: SessionUser,
  raw: unknown,
  deps: {
    erase: (actor: SessionUser, accountId: string) => Promise<unknown>;
    now?: Date;
  },
): Promise<DataRequestRecord> {
  assertCan(actor, "admin.manage");
  const input = parseInput(completeRequestSchema, raw);
  const before = await openRequest(actor, input.id);
  const erased = before.kind === "ERASE";
  if (erased && before.accountId) await deps.erase(actor, before.accountId);
  return withAudit<DataRequestRecord>(
    {
      actor,
      entity: "DataRequest",
      entityId: before.id,
      action: "UPDATE",
      before: auditedRequest(before),
      after: auditedRequest,
    },
    () =>
      tenantDb(actor.organisationId).dataRequest.update({
        where: { id: before.id },
        data: {
          status: "DONE",
          completedAt: deps.now ?? new Date(),
          outcome: input.outcome,
          handledById: actor.id,
          ...(erased ? { subject: ERASED_SUBJECT } : {}),
        },
        select: REQUEST,
      }),
  );
}

/** Closes a request as refused, with the reason (ADMIN only). Nothing is exported or erased. */
export async function refuseDataRequest(
  actor: SessionUser,
  raw: unknown,
  now: Date = new Date(),
): Promise<DataRequestRecord> {
  assertCan(actor, "admin.manage");
  const input = parseInput(refuseRequestSchema, raw);
  const before = await openRequest(actor, input.id);
  return withAudit<DataRequestRecord>(
    {
      actor,
      entity: "DataRequest",
      entityId: before.id,
      action: "UPDATE",
      before: auditedRequest(before),
      after: auditedRequest,
    },
    () =>
      tenantDb(actor.organisationId).dataRequest.update({
        where: { id: before.id },
        data: {
          status: "REFUSED",
          completedAt: now,
          outcome: input.outcome,
          handledById: actor.id,
        },
        select: REQUEST,
      }),
  );
}
