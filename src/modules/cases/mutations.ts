import "server-only";

import type { Prisma } from "@prisma/client";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { assertCan } from "@/lib/rbac";
import { tenantDb, type TenantClient } from "@/lib/tenant-db";
import { parseInput } from "@/lib/validation";
import { refreshInsights } from "@/modules/intelligence/mutations";

import { caseOwners, visibleAccount } from "./queries";
import { canMoveCase, resolvedAtFor } from "./service";
import { apiCaseSchema, caseInputSchema, moveCaseSchema, CASE_STATUS_LABEL } from "./types";

const FIELDS = {
  id: true,
  accountId: true,
  subject: true,
  body: true,
  severity: true,
  status: true,
  contactId: true,
  ownerId: true,
  openedAt: true,
  resolvedAt: true,
  source: true,
  externalRef: true,
} as const;
type SavedCase = Prisma.SupportCaseGetPayload<{ select: typeof FIELDS }>;

async function checkPeople(
  db: TenantClient,
  accountId: string,
  people: { contactId: string | null; ownerId: string | null },
) {
  if (
    people.contactId &&
    !(await db.contact.findFirst({
      where: { id: people.contactId, accountId },
      select: { id: true },
    }))
  ) {
    throw new AppError("VALIDATION", "Pick someone at this account.", {
      contactId: "Pick someone at this account.",
    });
  }
  if (people.ownerId && !(await caseOwners(db)).some((o) => o.id === people.ownerId)) {
    throw new AppError("VALIDATION", "Pick an owner from the list.", {
      ownerId: "Pick an owner from the list.",
    });
  }
}

/** A case changes the insights feed (a High or Critical one tells the account owner). */
async function afterChange(db: TenantClient) {
  await refreshInsights(db).catch(() => undefined);
}

async function editableCase(user: SessionUser, id: string): Promise<SavedCase> {
  assertCan(user, "records.edit");
  const db = tenantDb(user.organisationId);
  const found = await db.supportCase.findUnique({ where: { id }, select: FIELDS });
  if (!found || !(await visibleAccount(user, found.accountId))) {
    throw new AppError("NOT_FOUND", "That case isn't available.");
  }
  return found;
}

/** Logs a case on an account the user can see (E19-05). Audited. */
export async function createCase(user: SessionUser, accountId: string, raw: unknown) {
  assertCan(user, "records.edit");
  const db = tenantDb(user.organisationId);
  if (!(await visibleAccount(user, accountId))) {
    throw new AppError("NOT_FOUND", "That account isn't available.");
  }
  const data = parseInput(caseInputSchema, raw);
  await checkPeople(db, accountId, data);
  const saved = await withAudit<SavedCase>(
    {
      actor: user,
      entity: "SupportCase",
      entityId: (c) => c.id,
      action: "CREATE",
      after: (c: SavedCase) => c,
    },
    () =>
      db.supportCase.create({
        data: { ...data, accountId, ownerId: data.ownerId ?? user.id },
        select: FIELDS,
      }),
  );
  await afterChange(db);
  return saved;
}

/** Changes a case's subject, details, severity, contact or owner. Audited. */
export async function updateCase(user: SessionUser, id: string, raw: unknown) {
  const before = await editableCase(user, id);
  const db = tenantDb(user.organisationId);
  const data = parseInput(caseInputSchema, raw);
  await checkPeople(db, before.accountId, data);
  const saved = await withAudit<SavedCase>(
    {
      actor: user,
      entity: "SupportCase",
      entityId: id,
      action: "UPDATE",
      before,
      after: (c: SavedCase) => c,
    },
    () => db.supportCase.update({ where: { id }, data, select: FIELDS }),
  );
  await afterChange(db);
  return saved;
}

/** Moves a case between Open, Pending and Resolved (resolving stamps the time). Audited. */
export async function moveCase(
  user: SessionUser,
  id: string,
  raw: unknown,
  now: Date = new Date(),
) {
  const before = await editableCase(user, id);
  const { status } = parseInput(moveCaseSchema, raw);
  if (!canMoveCase(before.status, status)) {
    throw new AppError(
      "CONFLICT",
      `This case is ${CASE_STATUS_LABEL[before.status].toLowerCase()} already.`,
    );
  }
  const db = tenantDb(user.organisationId);
  const saved = await withAudit<SavedCase>(
    {
      actor: user,
      entity: "SupportCase",
      entityId: id,
      action: "UPDATE",
      before,
      after: (c: SavedCase) => c,
    },
    () =>
      db.supportCase.update({
        where: { id },
        data: { status, resolvedAt: resolvedAtFor(status, now) },
        select: FIELDS,
      }),
  );
  await afterChange(db);
  return saved;
}

/**
 * POST /api/v1/cases: a help desk's case on an account the key's user can see. The same
 * source and external id again returns the case already made, so a retry is safe. A contact is
 * matched by email at that account, if there is one.
 */
export async function createCaseFromApi(
  user: SessionUser,
  raw: unknown,
): Promise<{ case: SavedCase; created: boolean }> {
  assertCan(user, "records.edit");
  const db = tenantDb(user.organisationId);
  const input = parseInput(apiCaseSchema, raw);
  if (!(await visibleAccount(user, input.accountId))) {
    throw new AppError("NOT_FOUND", "That account isn't available.", {
      accountId: "No account with that id.",
    });
  }
  if (input.externalRef) {
    const existing = await db.supportCase.findFirst({
      where: { source: input.source, externalRef: input.externalRef },
      select: FIELDS,
    });
    if (existing) return { case: existing, created: false };
  }
  const contact = input.contactEmail
    ? await db.contact.findFirst({
        where: {
          accountId: input.accountId,
          email: { equals: input.contactEmail, mode: "insensitive" },
        },
        select: { id: true },
      })
    : null;
  const saved = await withAudit<SavedCase>(
    {
      actor: user,
      entity: "SupportCase",
      entityId: (c) => c.id,
      action: "CREATE",
      after: (c: SavedCase) => c,
    },
    () =>
      db.supportCase.create({
        data: {
          accountId: input.accountId,
          subject: input.subject,
          body: input.body || null,
          severity: input.severity,
          contactId: contact?.id ?? null,
          source: input.source,
          externalRef: input.externalRef ?? null,
        },
        select: FIELDS,
      }),
  );
  await afterChange(db);
  return { case: saved, created: true };
}
