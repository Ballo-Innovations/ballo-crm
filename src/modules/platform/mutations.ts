// platform module - the platform admin console (E12-14).
//
// Writes. Like queries.ts this uses the platform client (`db`) on purpose: a console command
// changes an organisation's own row (status, plan, trial end) from outside the organisation,
// and must work on one that is suspended or read-only, since this is how it is brought back.
// Order: platform admin check -> zod parse -> withAudit. Every command is written to the
// AFFECTED organisation's audit log, with the platform admin as the actor.

import "server-only";

import type { Plan, Prisma } from "@prisma/client";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { parseInput } from "@/lib/validation";
import { releaseOrganisationChannels } from "@/modules/leadgen/channels/store";

import { assertPlatformAdmin, CONSOLE_FIELDS, platformOrganisationSlug } from "./queries";
import { applyCommand, normalisePromoCode, PROMO_CODE_PATTERN, promoCodeUsable } from "./service";
import {
  consoleCommandSchema,
  organisationIdSchema,
  promoCodeIdSchema,
  promoCodeSchema,
  type PromoCodeRow,
} from "./types";

export type ConsoleResult = {
  id: string;
  name: string;
  plan: string;
  status: string;
  trialEndsAt: Date | null;
};

/** What the audit log keeps of an organisation: the fields a command can change. */
function audited(org: {
  status: string;
  plan: string;
  trialEndsAt: Date | null;
  paidUntil: Date | null;
  suspendedFrom: string | null;
}) {
  return {
    status: org.status,
    plan: org.plan,
    trialEndsAt: org.trialEndsAt?.toISOString() ?? null,
    paidUntil: org.paidUntil?.toISOString() ?? null,
    suspendedFrom: org.suspendedFrom,
  };
}

/**
 * Runs one console command on one organisation: suspend, reactivate, activate, end or extend
 * its trial, or change its plan. Platform admins only (NOT_FOUND for anyone else). A command
 * that does not apply to the organisation's state is refused with CONFLICT and changes nothing.
 */
export async function runConsoleCommand(
  actor: SessionUser | null,
  rawOrganisationId: unknown,
  rawCommand: unknown,
  now: Date = new Date(),
): Promise<ConsoleResult> {
  await assertPlatformAdmin(actor);
  const organisationId = parseInput(organisationIdSchema, rawOrganisationId);
  const command = parseInput(consoleCommandSchema, rawCommand);

  const org = await db.organisation.findUnique({
    where: { id: organisationId },
    select: CONSOLE_FIELDS,
  });
  if (!org) throw new AppError("NOT_FOUND", "That organisation isn't available.");

  const outcome = applyCommand(
    { ...org, isPlatformOrganisation: org.slug === platformOrganisationSlug() },
    command,
    now,
  );
  if (!outcome.ok) throw new AppError("CONFLICT", outcome.message);

  const saved = await withAudit(
    {
      actor,
      // The change is about this organisation, not the admin's own: it goes in ITS audit log.
      organisationId: org.id,
      asPlatform: true,
      entity: "Organisation",
      entityId: org.id,
      action: "UPDATE",
      before: audited(org),
      after: (o: typeof org) => audited(o),
    },
    () =>
      db.organisation.update({
        where: { id: org.id },
        data: outcome.patch,
        select: CONSOLE_FIELDS,
      }),
  );
  // A suspended organisation's channel tokens are revoked and deleted, its webhook subscriptions
  // removed and its channel sources stopped (E13-05). Never throws.
  if (command.action === "suspend") {
    await releaseOrganisationChannels(org.id, { actor, reason: "SUSPENDED" });
  }
  const { id, name, plan, status, trialEndsAt } = saved;
  return { id, name, plan, status, trialEndsAt };
}

// ---------- Promo codes ----------

type PromoRecord = Omit<PromoCodeRow, "usable">;

const PROMO_FIELDS = {
  id: true,
  code: true,
  note: true,
  plan: true,
  maxRedemptions: true,
  redemptions: true,
  expiresAt: true,
  active: true,
  createdAt: true,
} as const;

/** The admin's own organisation, where console changes to promo codes are audited. */
function auditOrganisation(actor: SessionUser | null): string {
  if (!actor?.organisationId) throw new AppError("NOT_FOUND", "Not found.");
  return actor.organisationId;
}

/** A platform admin creates a promo code. A code that already exists is refused. */
export async function createPromoCode(
  actor: SessionUser | null,
  raw: unknown,
  now: Date = new Date(),
): Promise<PromoCodeRow> {
  await assertPlatformAdmin(actor);
  const input = parseInput(promoCodeSchema, raw);
  const taken = await db.promoCode.findUnique({
    where: { code: input.code },
    select: { id: true },
  });
  if (taken) {
    throw new AppError("VALIDATION", "That code already exists.", {
      code: "That code already exists.",
    });
  }
  const created = await withAudit<PromoRecord>(
    {
      actor,
      organisationId: auditOrganisation(actor),
      asPlatform: true,
      entity: "PromoCode",
      entityId: (c) => c.id,
      action: "CREATE",
      after: (c: PromoRecord) => c,
    },
    () =>
      db.promoCode.create({
        data: { ...input, createdById: actor?.id ?? null },
        select: PROMO_FIELDS,
      }),
  );
  return { ...created, usable: promoCodeUsable(created, now) };
}

/** A platform admin switches a promo code off (or back on). Workspaces that used it keep their plan. */
export async function setPromoCodeActive(
  actor: SessionUser | null,
  rawId: unknown,
  active: boolean,
  now: Date = new Date(),
): Promise<PromoCodeRow> {
  await assertPlatformAdmin(actor);
  const id = parseInput(promoCodeIdSchema, rawId);
  const before = await db.promoCode.findUnique({ where: { id }, select: PROMO_FIELDS });
  if (!before) throw new AppError("NOT_FOUND", "That code isn't available.");
  const saved = await withAudit<PromoRecord>(
    {
      actor,
      organisationId: auditOrganisation(actor),
      asPlatform: true,
      entity: "PromoCode",
      entityId: id,
      action: "UPDATE",
      before,
      after: (c: PromoRecord) => c,
    },
    () => db.promoCode.update({ where: { id }, data: { active }, select: PROMO_FIELDS }),
  );
  return { ...saved, usable: promoCodeUsable(saved, now) };
}

/**
 * Uses one redemption of a code inside the sign-up's transaction, or returns null when it cannot
 * be used. One conditional UPDATE does the check and the count together, so two sign-ups racing
 * for the last use cannot both get it.
 */
export async function redeemPromoCode(
  tx: Prisma.TransactionClient,
  raw: string,
  now: Date,
): Promise<{ id: string; plan: Plan } | null> {
  const code = normalisePromoCode(raw);
  if (!PROMO_CODE_PATTERN.test(code)) return null;
  const rows = await tx.$queryRaw<{ id: string; plan: Plan }[]>`
    UPDATE "PromoCode"
    SET "redemptions" = "redemptions" + 1
    WHERE "code" = ${code}
      AND "active" = true
      AND ("expiresAt" IS NULL OR "expiresAt" > ${now})
      AND ("maxRedemptions" IS NULL OR "redemptions" < "maxRedemptions")
    RETURNING "id", "plan"::text AS "plan"`;
  return rows[0] ?? null;
}
