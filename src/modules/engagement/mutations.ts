// engagement module - writes. Each takes the signed-in user explicitly so it can be tested
// against a real database; `actions.ts` wraps them as server actions with the session user.
// Order per AGENTS.md: role check -> zod parse -> withAudit.

import "server-only";

import type { EngagementEvent } from "@prisma/client";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { getOrganisationLocale } from "@/lib/organisation";
import { tenantDb, type TenantClient } from "@/lib/tenant-db";
import { AppError } from "@/lib/errors";
import { accountReadFilter, assertCan } from "@/lib/rbac";
import { parseInput } from "@/lib/validation";

import { recomputeAccountOpportunities } from "@/modules/intelligence/mutations";

import { accountEngagementScore, engagementWindowStart, occurredAtFromDate } from "./service";
import { logEventInputSchema } from "./types";

/**
 * Recomputes and stores `Account.engagementScore` from the account's events in the last 90
 * days (scoring spec). Call it after any change to an account's engagement events, inside the
 * same transaction when there is one. Returns the new score. The account's open deals are
 * rescored in the same step (E4-02), so every caller gets that for free.
 */
export async function recomputeAccountEngagementScore(
  client: TenantClient,
  accountId: string,
  opts: { now?: Date } = {},
): Promise<number> {
  const now = opts.now ?? new Date();
  const events = await client.engagementEvent.findMany({
    where: { accountId, occurredAt: { gte: engagementWindowStart(now), lte: now } },
    select: { type: true, occurredAt: true },
  });
  const score = accountEngagementScore(events, now);
  await client.account.update({ where: { id: accountId }, data: { engagementScore: score } });
  // Recompute trigger (E4-02): an engagement event on the account rescores its open deals.
  await recomputeAccountOpportunities(client, accountId, { now });
  return score;
}

export type LoggedEvent = { event: EngagementEvent; engagementScore: number };

/**
 * Logs a DC tour, demo, event or meeting against an account the user can see (E3-01), with an
 * optional contact and deal from that account, and recomputes the account engagement score in
 * the same transaction. Marketing, reps, managers and admins may log (permission matrix).
 */
export async function logEngagementEvent(
  user: SessionUser,
  raw: unknown,
  now: Date = new Date(),
): Promise<LoggedEvent> {
  const db = tenantDb(user.organisationId);
  assertCan(user, "engagement.log");
  const input = parseInput(logEventInputSchema, raw);
  const { timeZone } = await getOrganisationLocale(user.organisationId);
  const occurredAt = occurredAtFromDate(input.date, now, timeZone);
  if (!occurredAt) {
    throw new AppError("VALIDATION", "Check the highlighted fields.", {
      date: "Pick a date up to today: log what already happened.",
    });
  }

  const account = await db.account.findFirst({
    where: { AND: [accountReadFilter(user), { id: input.accountId }] },
    select: { id: true },
  });
  if (!account) {
    throw new AppError("VALIDATION", "Check the highlighted fields.", {
      accountId: "Pick an account from the list.",
    });
  }
  if (input.contactId) {
    const contact = await db.contact.findFirst({
      where: { id: input.contactId, accountId: account.id },
      select: { id: true },
    });
    if (!contact) {
      throw new AppError("VALIDATION", "Check the highlighted fields.", {
        contactId: "Pick a contact at this account.",
      });
    }
  }
  if (input.opportunityId) {
    const opp = await db.opportunity.findFirst({
      where: { id: input.opportunityId, accountId: account.id },
      select: { id: true },
    });
    if (!opp) {
      throw new AppError("VALIDATION", "Check the highlighted fields.", {
        opportunityId: "Pick a deal on this account.",
      });
    }
  }

  return withAudit<LoggedEvent>(
    {
      actor: user,
      entity: "EngagementEvent",
      entityId: (r) => r.event.id,
      action: "CREATE",
      after: (r: LoggedEvent) => r.event,
    },
    () =>
      db.$transaction(async (tx) => {
        const event = await tx.engagementEvent.create({
          data: {
            accountId: account.id,
            contactId: input.contactId,
            opportunityId: input.opportunityId,
            type: input.type,
            title: input.title,
            body: input.body,
            productCode: input.productCode,
            occurredAt,
            createdById: user.id,
          },
        });
        const engagementScore = await recomputeAccountEngagementScore(tx, account.id, { now });
        return { event, engagementScore };
      }),
  );
}
