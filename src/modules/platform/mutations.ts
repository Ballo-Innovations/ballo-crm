// platform module - the platform admin console (E12-14).
//
// Writes. Like queries.ts this uses the platform client (`db`) on purpose: a console command
// changes an organisation's own row (status, plan, trial end) from outside the organisation,
// and must work on one that is suspended or read-only, since this is how it is brought back.
// Order: platform admin check -> zod parse -> withAudit. Every command is written to the
// AFFECTED organisation's audit log, with the platform admin as the actor.

import "server-only";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { parseInput } from "@/lib/validation";
import { releaseOrganisationChannels } from "@/modules/leadgen/channels/store";

import { assertPlatformAdmin, CONSOLE_FIELDS, platformOrganisationSlug } from "./queries";
import { applyCommand } from "./service";
import { consoleCommandSchema, organisationIdSchema } from "./types";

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
