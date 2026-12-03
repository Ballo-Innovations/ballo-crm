// accounts module - writes. Each takes the signed-in user explicitly so it can be tested
// against a real database; `actions.ts` wraps them as server actions with the session user.
// Order per AGENTS.md: role check -> zod parse -> withAudit.

import "server-only";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { tenantDb } from "@/lib/tenant-db";
import { AppError } from "@/lib/errors";
import { accountReadFilter, assertCan, canEditRecord } from "@/lib/rbac";
import { parseInput } from "@/lib/validation";
import { assertSectorOffered } from "@/modules/sectors/queries";
import { customFieldsData, customValuesFor } from "@/modules/customfields/mutations";
import { withoutCustom } from "@/modules/customfields/service";

import { resolveAccountOwner } from "./service";
import { accountInputSchema, contactInputSchema, type ContactRow } from "./types";

const CONTACT_FIELDS = {
  id: true,
  accountId: true,
  firstName: true,
  lastName: true,
  title: true,
  email: true,
  phone: true,
  influence: true,
  stance: true,
  customFields: true,
} as const;

/**
 * The account, if this user may change it. Hidden accounts are NOT_FOUND (the same answer as
 * a missing one, so ids do not leak); visible but not theirs to edit is FORBIDDEN.
 */
async function editableAccount(user: SessionUser, accountId: string) {
  const db = tenantDb(user.organisationId);
  assertCan(user, "records.edit");
  const account = await db.account.findFirst({
    where: { AND: [accountReadFilter(user), { id: accountId }] },
    select: { id: true, ownerId: true },
  });
  if (!account) throw new AppError("NOT_FOUND", "That account isn't available.");
  if (!canEditRecord(user, account)) {
    throw new AppError("FORBIDDEN", "Only the account owner or a manager can change this account.");
  }
  return account;
}

async function editableContact(user: SessionUser, contactId: string) {
  const db = tenantDb(user.organisationId);
  assertCan(user, "records.edit");
  const contact = await db.contact.findUnique({ where: { id: contactId }, select: CONTACT_FIELDS });
  if (!contact) throw new AppError("NOT_FOUND", "That contact isn't available.");
  await editableAccount(user, contact.accountId);
  return contact;
}

export async function createContact(
  user: SessionUser,
  accountId: string,
  raw: unknown,
): Promise<ContactRow> {
  const db = tenantDb(user.organisationId);
  await editableAccount(user, accountId);
  const data = withoutCustom(parseInput(contactInputSchema, raw));
  // E18-03: the organisation's custom fields, checked against their definitions.
  const custom = customFieldsData(await customValuesFor(db, "CONTACT", raw));
  return withAudit<ContactRow & { accountId: string }>(
    {
      actor: user,
      entity: "Contact",
      entityId: (c) => c.id,
      action: "CREATE",
      after: (c: ContactRow) => c,
    },
    () => db.contact.create({ data: { ...data, ...custom, accountId }, select: CONTACT_FIELDS }),
  );
}

export async function updateContact(
  user: SessionUser,
  contactId: string,
  raw: unknown,
): Promise<ContactRow> {
  const db = tenantDb(user.organisationId);
  const before = await editableContact(user, contactId);
  const data = withoutCustom(parseInput(contactInputSchema, raw));
  const custom = customFieldsData(await customValuesFor(db, "CONTACT", raw, before.customFields));
  return withAudit<ContactRow & { accountId: string }>(
    {
      actor: user,
      entity: "Contact",
      entityId: contactId,
      action: "UPDATE",
      before,
      after: (c: ContactRow) => c,
    },
    () =>
      db.contact.update({
        where: { id: contactId },
        data: { ...data, ...custom },
        select: CONTACT_FIELDS,
      }),
  );
}

export async function deleteContact(user: SessionUser, contactId: string): Promise<void> {
  const db = tenantDb(user.organisationId);
  const before = await editableContact(user, contactId);
  await withAudit(
    { actor: user, entity: "Contact", entityId: contactId, action: "DELETE", before },
    async () => {
      await db.contact.delete({ where: { id: contactId } });
    },
  );
}

// ---------- Account details (first-run audit) ----------

const ACCOUNT_EDIT_FIELDS = {
  id: true,
  name: true,
  sector: true,
  tier: true,
  lifecycle: true,
  city: true,
  website: true,
  employees: true,
  sites: true,
  ownerId: true,
  customFields: true,
} as const;

/**
 * Edit an account's name, sector, tier, lifecycle, city, website, size and (managers and admins
 * only) owner. The owner must be an active user. Audited with before and after.
 */
export async function updateAccount(user: SessionUser, accountId: string, raw: unknown) {
  const db = tenantDb(user.organisationId);
  await editableAccount(user, accountId);
  const { ownerId: requested, ...data } = withoutCustom(parseInput(accountInputSchema, raw));
  const before = await db.account.findUniqueOrThrow({
    where: { id: accountId },
    select: ACCOUNT_EDIT_FIELDS,
  });
  // One of the organisation's own sectors, in use (an account keeps an archived one it had).
  await assertSectorOffered(db, data.sector, { current: before.sector });
  const ownerId = resolveAccountOwner(user, before.ownerId, requested);
  const custom = customFieldsData(await customValuesFor(db, "ACCOUNT", raw, before.customFields));
  if (ownerId !== before.ownerId) {
    // Through the tenant client a user lookup only sees this organisation's members.
    const owner = await db.user.findFirst({
      where: {
        id: ownerId,
        memberships: { some: { organisationId: user.organisationId, active: true } },
      },
      select: { id: true },
    });
    if (!owner) {
      throw new AppError("VALIDATION", "Pick an active user to own the account.", {
        ownerId: "Pick an active user to own the account.",
      });
    }
  }
  return withAudit(
    {
      actor: user,
      entity: "Account",
      entityId: accountId,
      action: "UPDATE",
      before,
      after: (a: typeof before) => a,
    },
    () =>
      db.account.update({
        where: { id: accountId },
        data: { ...data, ...custom, ownerId },
        select: ACCOUNT_EDIT_FIELDS,
      }),
  );
}
