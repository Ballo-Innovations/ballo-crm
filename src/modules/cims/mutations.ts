// cims module - writes. Each takes the signed-in user explicitly so it can be tested against a
// real database; `actions.ts` and the API routes wrap them with the session user.
// Order per AGENTS.md: role check -> zod parse -> withAudit.

import "server-only";

import { generateApiKey, hashApiKey } from "@/lib/api-key";
import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { db as platformDb } from "@/lib/db";
import { tenantDb, type TenantClient } from "@/lib/tenant-db";
import { AppError } from "@/lib/errors";
import { hashPassword } from "@/lib/password";
import { assertCan } from "@/lib/rbac";
import { planAllows, PLANS, seatLimit } from "@/lib/plans";
import { parseInput } from "@/lib/validation";
import { seatsLeft } from "@/modules/organisations/service";

import { MEMBER_FIELDS, toUserRow } from "./queries";
import { leavesNoAdmin } from "./service";
import {
  type AccountExport,
  consentSchema,
  ERASED_NAME,
  newApiKeySchema,
  newUserSchema,
  productInputSchema,
  type ProductRow,
  userChangeSchema,
  type UserRow,
} from "./types";

/** Refuses with CONFLICT when every seat of the organisation's plan is taken (ADR-005). */
async function assertSeatFree(organisationId: string): Promise<void> {
  const [org, active] = await Promise.all([
    platformDb.organisation.findUniqueOrThrow({
      where: { id: organisationId },
      select: { plan: true },
    }),
    platformDb.membership.count({ where: { organisationId, active: true } }),
  ]);
  if (seatsLeft(org.plan, active) === 0) {
    throw new AppError(
      "CONFLICT",
      `Your ${PLANS[org.plan].name} plan has ${seatLimit(org.plan)} users and all are in use. Deactivate someone or move to a larger plan.`,
    );
  }
}

/**
 * Adds a user to the admin's organisation (ADMIN only). The password is stored hashed and never
 * audited. An email that already has a BalloCRM account (in another organisation) is added as a
 * member here and keeps its own name and password: one person, several organisations (ADR-005).
 * Users and memberships are platform tables, so these writes name the organisation themselves.
 */
export async function createUser(actor: SessionUser, raw: unknown): Promise<UserRow> {
  assertCan(actor, "admin.manage");
  const { password, name, email, role, teamId } = parseInput(newUserSchema, raw);
  const organisationId = actor.organisationId;
  const existing = await platformDb.user.findUnique({
    where: { email },
    select: { id: true, memberships: { where: { organisationId }, select: { id: true } } },
  });
  if (existing?.memberships.length) {
    throw new AppError("VALIDATION", "Someone already uses this email.", {
      email: "Someone already uses this email.",
    });
  }
  await assertSeatFree(organisationId);
  const hash = existing ? null : await hashPassword(password);
  return withAudit<UserRow>(
    { actor, entity: "User", entityId: (u) => u.id, action: "CREATE", after: (u: UserRow) => u },
    async () => {
      const membership = await platformDb.membership.create({
        data: {
          organisation: { connect: { id: organisationId } },
          role,
          teamId,
          user: existing
            ? { connect: { id: existing.id } }
            : { create: { name, email, password: hash!, lastOrganisationId: organisationId } },
        },
        select: MEMBER_FIELDS,
      });
      return toUserRow(membership);
    },
  );
}

/**
 * Changes a user's role or active status in the admin's organisation (ADMIN only). The last
 * active ADMIN can be neither demoted nor deactivated, so nobody is ever locked out of Settings.
 * Someone who is not a member of this organisation is NOT_FOUND, whoever they are elsewhere.
 */
export async function changeUser(actor: SessionUser, id: string, raw: unknown): Promise<UserRow> {
  assertCan(actor, "admin.manage");
  const change = parseInput(userChangeSchema, raw);
  const organisationId = actor.organisationId;
  const key = { userId_organisationId: { userId: id, organisationId } };
  const found = await platformDb.membership.findUnique({ where: key, select: MEMBER_FIELDS });
  if (!found) throw new AppError("NOT_FOUND", "That user isn't available.");
  const before = toUserRow(found);
  const admins = (
    await platformDb.membership.findMany({
      where: { organisationId, OR: [{ role: "ADMIN" }, { userId: id }] },
      select: { userId: true, role: true, active: true },
    })
  ).map(({ userId, ...m }) => ({ id: userId, ...m }));
  // Bringing someone back takes a seat, exactly as adding them did.
  if (change.active === true && !before.active) await assertSeatFree(organisationId);
  if (leavesNoAdmin(admins, id, change)) {
    throw new AppError(
      "CONFLICT",
      "Keep at least one active admin: make someone else admin first.",
    );
  }
  return withAudit<UserRow>(
    { actor, entity: "User", entityId: id, action: "UPDATE", before, after: (u: UserRow) => u },
    async () =>
      toUserRow(
        await platformDb.membership.update({ where: key, data: change, select: MEMBER_FIELDS }),
      ),
  );
}

// ---------- API keys (E8-03) ----------

type SavedKey = { id: string; name: string; userId: string; createdAt: Date };
const KEY_FIELDS = { id: true, name: true, userId: true, createdAt: true } as const;

/**
 * Makes an API key (ADMIN only) for the admin or another active user; calls with it carry that
 * user's role and row filters. The full key is returned once; only its hash is stored, and
 * neither is audited.
 */
export async function createApiKey(
  actor: SessionUser,
  raw: unknown,
): Promise<{ key: string; apiKey: SavedKey }> {
  const db = tenantDb(actor.organisationId);
  assertCan(actor, "admin.manage");
  const { plan } = await platformDb.organisation.findUniqueOrThrow({
    where: { id: actor.organisationId },
    select: { plan: true },
  });
  if (!planAllows(plan, "api")) {
    throw new AppError("FORBIDDEN", "API keys are part of the Growth plan. Move up to use them.");
  }
  const data = parseInput(newApiKeySchema, raw);
  const userId = data.userId ?? actor.id;
  // The owner must be an active member of this organisation; the key acts with their role here.
  const owner = await platformDb.membership.findUnique({
    where: { userId_organisationId: { userId, organisationId: actor.organisationId } },
    select: { active: true },
  });
  if (!owner?.active) {
    throw new AppError("VALIDATION", "Pick an active user.", { userId: "Pick an active user." });
  }
  const key = generateApiKey();
  const apiKey = await withAudit<SavedKey>(
    { actor, entity: "ApiKey", entityId: (k) => k.id, action: "CREATE", after: (k: SavedKey) => k },
    () =>
      db.apiKey.create({
        data: { name: data.name, userId, hash: hashApiKey(key) },
        select: KEY_FIELDS,
      }),
  );
  return { key, apiKey };
}

/** Revokes a key (ADMIN only): it is deleted, so it answers 401 from then on. Audited. */
export async function revokeApiKey(actor: SessionUser, id: string): Promise<void> {
  const db = tenantDb(actor.organisationId);
  assertCan(actor, "admin.manage");
  const before = await db.apiKey.findUnique({ where: { id }, select: KEY_FIELDS });
  if (!before) throw new AppError("NOT_FOUND", "That key isn't available.");
  await withAudit({ actor, entity: "ApiKey", entityId: id, action: "DELETE", before }, () =>
    db.apiKey.delete({ where: { id }, select: { id: true } }),
  );
}

// ---------- Data protection (E8-05) ----------

async function accountOrThrow(db: TenantClient, id: string) {
  const account = await db.account.findUnique({ where: { id }, select: { id: true } });
  if (!account) throw new AppError("NOT_FOUND", "That account isn't available.");
}

/**
 * Data-protection export (TC-71, ADMIN only): the account with its contacts, opportunities and
 * contracts as JSON. Audited as EXPORT with counts only, so the log holds no personal data.
 */
export async function exportAccount(actor: SessionUser, accountId: string): Promise<AccountExport> {
  const db = tenantDb(actor.organisationId);
  assertCan(actor, "admin.manage");
  await accountOrThrow(db, accountId);
  return withAudit<AccountExport>(
    {
      actor,
      entity: "Account",
      entityId: accountId,
      action: "EXPORT",
      after: (b: AccountExport) => ({
        contacts: b.contacts.length,
        opportunities: b.opportunities.length,
        contracts: b.contracts.length,
      }),
    },
    async () => {
      const { contacts, opportunities, contracts, ...account } = await db.account.findUniqueOrThrow(
        {
          where: { id: accountId },
          include: {
            contacts: true,
            opportunities: { include: { committee: true } },
            contracts: { include: { signers: { omit: { token: true } } } },
          },
        },
      );
      return { exportedAt: new Date().toISOString(), account, contacts, opportunities, contracts };
    },
  );
}

/**
 * Data-protection erase (TC-72, ADMIN only): every contact at the account becomes "Erased" with
 * no email, phone or title. Deals, contracts and the account itself stay, as do contract
 * signers (the signed record). Audited as ERASE with counts only.
 */
export async function eraseAccount(
  actor: SessionUser,
  accountId: string,
): Promise<{ contactsErased: number }> {
  const db = tenantDb(actor.organisationId);
  assertCan(actor, "admin.manage");
  await accountOrThrow(db, accountId);
  const before = { contacts: await db.contact.count({ where: { accountId } }) };
  return withAudit(
    {
      actor,
      entity: "Account",
      entityId: accountId,
      action: "ERASE",
      before,
      after: (r: { contactsErased: number }) => r,
    },
    async () => {
      const { count } = await db.contact.updateMany({
        where: { accountId },
        data: { firstName: ERASED_NAME, lastName: "", email: null, phone: null, title: null },
      });
      return { contactsErased: count };
    },
  );
}

/** Turns marketing consent on or off for an account (ADMIN only). Audited. */
export async function setMarketingConsent(actor: SessionUser, accountId: string, raw: unknown) {
  const db = tenantDb(actor.organisationId);
  assertCan(actor, "admin.manage");
  const { consent } = parseInput(consentSchema, raw);
  const before = await db.account.findUnique({
    where: { id: accountId },
    select: { id: true, consentMarketing: true },
  });
  if (!before) throw new AppError("NOT_FOUND", "That account isn't available.");
  return withAudit(
    {
      actor,
      entity: "Account",
      entityId: accountId,
      action: "UPDATE",
      before,
      after: (a: { id: string; consentMarketing: boolean }) => a,
    },
    () =>
      db.account.update({
        where: { id: accountId },
        data: { consentMarketing: consent },
        select: { id: true, consentMarketing: true },
      }),
  );
}

// ---------- Product catalogue (first-run audit) ----------

const PRODUCT_FIELDS = { code: true, name: true, category: true, listPrice: true } as const;

/** Adds a product to the catalogue (ADMIN only). Codes are unique and never change. */
export async function createProduct(actor: SessionUser, raw: unknown): Promise<ProductRow> {
  const db = tenantDb(actor.organisationId);
  assertCan(actor, "admin.manage");
  const data = parseInput(productInputSchema, raw);
  const taken = await db.product.findUnique({
    where: { organisationId_code: { organisationId: actor.organisationId, code: data.code } },
    select: { code: true },
  });
  if (taken) {
    throw new AppError("VALIDATION", "Another product already uses this code.", {
      code: "Another product already uses this code.",
    });
  }
  return withAudit<ProductRow>(
    {
      actor,
      entity: "Product",
      entityId: (p) => p.code,
      action: "CREATE",
      after: (p: ProductRow) => p,
    },
    () => db.product.create({ data, select: PRODUCT_FIELDS }),
  );
}

/** Edits a product's name, category and list price (ADMIN only); the code stays. */
export async function updateProduct(
  actor: SessionUser,
  code: string,
  raw: unknown,
): Promise<ProductRow> {
  const db = tenantDb(actor.organisationId);
  assertCan(actor, "admin.manage");
  const before = await db.product.findUnique({
    where: { organisationId_code: { organisationId: actor.organisationId, code } },
    select: PRODUCT_FIELDS,
  });
  if (!before) throw new AppError("NOT_FOUND", "That product isn't available.");
  const { code: _ignored, ...data } = parseInput(productInputSchema, { ...(raw as object), code });
  return withAudit<ProductRow>(
    {
      actor,
      entity: "Product",
      entityId: code,
      action: "UPDATE",
      before,
      after: (p: ProductRow) => p,
    },
    () =>
      db.product.update({
        where: { organisationId_code: { organisationId: actor.organisationId, code } },
        data,
        select: PRODUCT_FIELDS,
      }),
  );
}
