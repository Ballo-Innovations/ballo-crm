// accounts module - writes. Each takes the signed-in user explicitly so it can be tested
// against a real database; `actions.ts` wraps them as server actions with the session user.
// Order per AGENTS.md: role check -> zod parse -> withAudit.

import "server-only";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { tenantDb } from "@/lib/tenant-db";
import { AppError } from "@/lib/errors";
import { accountReadFilter, assertCan, canEditRecord, mayAssignTo } from "@/lib/rbac";
import { parseInput } from "@/lib/validation";
import { assertSectorOffered } from "@/modules/sectors/queries";
import { customFieldsData, customValuesFor } from "@/modules/customfields/mutations";
import { withoutCustom } from "@/modules/customfields/service";

import { personName, resolveAccountOwner } from "./service";
import {
  accountInputSchema,
  contactInputSchema,
  personInputSchema,
  reassignAccountsSchema,
  type ContactRow,
} from "./types";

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
    select: { id: true, ownerId: true, kind: true },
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
  const account = await editableAccount(user, accountId);
  const data = withoutCustom(parseInput(contactInputSchema, raw));
  // E21-01: a person served on their own is their account's one contact.
  if (account.kind === "PERSON" && (await db.contact.count({ where: { accountId } })) > 0) {
    throw new AppError(
      "VALIDATION",
      "A person has no other contacts. Add them as their own person.",
    );
  }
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
      db.$transaction(async (tx) => {
        const saved = await tx.contact.update({
          where: { id: contactId },
          data: { ...data, ...custom },
          select: CONTACT_FIELDS,
        });
        // E21-01: a person's account carries their name.
        await tx.account.updateMany({
          where: { id: saved.accountId, kind: "PERSON" },
          data: { name: personName(saved.firstName, saved.lastName) },
        });
        return saved;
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

/** A user who may own an account: an active member of this organisation. */
async function assertActiveOwner(user: SessionUser, ownerId: string) {
  // Through the tenant client a user lookup only sees this organisation's members.
  const owner = await tenantDb(user.organisationId).user.findFirst({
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

/**
 * New account (Quick add): the same fields as Edit account. The creator owns it; a manager or
 * admin may hand it to another active member. Audited.
 */
export async function createAccount(user: SessionUser, raw: unknown): Promise<{ id: string }> {
  assertCan(user, "records.edit");
  const { ownerId: requested, ...data } = parseInput(accountInputSchema, raw);
  const ownerId = resolveAccountOwner(user, user.id, requested);
  if (ownerId !== user.id) await assertActiveOwner(user, ownerId);
  const db = tenantDb(user.organisationId);
  // One of the organisation's own sectors, and not an archived one.
  await assertSectorOffered(db, data.sector);
  const made = await withAudit(
    {
      actor: user,
      entity: "Account",
      entityId: (a: { id: string }) => a.id,
      action: "CREATE",
      after: (a: { id: string }) => a,
    },
    () =>
      db.account.create({
        data: { ...data, ownerId },
        select: ACCOUNT_EDIT_FIELDS,
      }),
  );
  return { id: made.id };
}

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
  if (ownerId !== before.ownerId) await assertActiveOwner(user, ownerId);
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

/**
 * E21-01: a person served on their own (a member, a parent, a patient). Stored as a PERSON
 * account named after them, holding them as its one contact, so deals, the timeline and
 * messages work as for any account. The creator owns it unless a manager hands it on. Audited.
 */
export async function createPerson(user: SessionUser, raw: unknown): Promise<{ id: string }> {
  assertCan(user, "records.edit");
  const {
    ownerId: requested,
    firstName,
    lastName,
    email,
    phone,
    sector,
    lifecycle,
  } = parseInput(personInputSchema, raw);
  const ownerId = resolveAccountOwner(user, user.id, requested);
  if (ownerId !== user.id) await assertActiveOwner(user, ownerId);
  const db = tenantDb(user.organisationId);
  await assertSectorOffered(db, sector);
  const contactData = withoutCustom(
    parseInput(contactInputSchema, {
      firstName,
      lastName,
      email,
      phone,
      influence: "3",
      stance: "NEUTRAL",
    }),
  );
  return withAudit(
    {
      actor: user,
      entity: "Account",
      entityId: (a: { id: string }) => a.id,
      action: "CREATE",
      after: (a: { id: string }) => ({ ...a, kind: "PERSON" }),
    },
    () =>
      db.$transaction(async (tx) => {
        const account = await tx.account.create({
          data: {
            kind: "PERSON",
            name: personName(firstName, lastName),
            sector,
            ownerId,
            ...(lifecycle ? { lifecycle } : {}),
          },
          select: { id: true },
        });
        await tx.contact.create({ data: { ...contactData, accountId: account.id } });
        return account;
      }),
  );
}

/**
 * Bulk owner change from the accounts list: hand the selected accounts to one active member.
 * Only users who may assign owners (managers and admins, within their reporting line) can do
 * it, and only for accounts they may edit; hidden ids are NOT_FOUND. Every account is checked
 * before any changes; one audit entry per account that changes.
 */
export async function reassignAccounts(
  user: SessionUser,
  raw: unknown,
): Promise<{ changed: number }> {
  assertCan(user, "records.edit");
  const { accountIds, ownerId } = parseInput(reassignAccountsSchema, raw);
  if (!mayAssignTo(user, ownerId)) {
    throw new AppError("FORBIDDEN", "Only a manager or admin can change who owns accounts.");
  }
  await assertActiveOwner(user, ownerId);
  const db = tenantDb(user.organisationId);
  const ids = [...new Set(accountIds)];
  const accounts = await db.account.findMany({
    where: { AND: [accountReadFilter(user), { id: { in: ids } }] },
    select: { id: true, ownerId: true },
  });
  if (accounts.length !== ids.length) {
    throw new AppError("NOT_FOUND", "Some of those accounts aren't available. Refresh and try again.");
  }
  if (accounts.some((a) => !canEditRecord(user, a))) {
    throw new AppError("FORBIDDEN", "You can only change accounts you or your team own.");
  }
  const toChange = accounts.filter((a) => a.ownerId !== ownerId);
  for (const a of toChange) {
    await withAudit(
      {
        actor: user,
        entity: "Account",
        entityId: a.id,
        action: "UPDATE",
        before: { ownerId: a.ownerId },
        after: (x: { ownerId: string }) => x,
      },
      () =>
        db.account.update({ where: { id: a.id }, data: { ownerId }, select: { ownerId: true } }),
    );
  }
  return { changed: toChange.length };
}
