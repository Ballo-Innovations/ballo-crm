// abm module - writes. Each takes the signed-in user explicitly so it can be tested against a
// real database; `actions.ts` wraps them as server actions with the session user.
// Order per AGENTS.md: role check -> zod parse -> withAudit.

import "server-only";

import { Prisma } from "@prisma/client";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { tenantDb } from "@/lib/tenant-db";
import { AppError } from "@/lib/errors";
import { accountReadFilter, assertCan, canEditRecord, opportunityReadFilter } from "@/lib/rbac";
import { parseInput } from "@/lib/validation";
import { recomputeOpportunity } from "@/modules/intelligence/mutations";

import { parsePlaybook, planText, togglePlaybookTask } from "./service";
import {
  accountPlanSchema,
  committeeAddSchema,
  committeeUpdateSchema,
  playbookToggleSchema,
  STRATEGIC_TIERS,
  type PlaybookTask,
} from "./types";

const MEMBER_FIELDS = {
  id: true,
  opportunityId: true,
  contactId: true,
  role: true,
  engaged: true,
} as const;

type SavedMember = {
  id: string;
  opportunityId: string;
  contactId: string;
  role: string;
  engaged: boolean;
};

/**
 * The deal, if this user may change its committee: the same rule as editing the deal
 * (ADMIN and MANAGER any, REP their own). Hidden deals are NOT_FOUND so ids do not leak.
 */
async function editableDeal(user: SessionUser, opportunityId: string) {
  const db = tenantDb(user.organisationId);
  assertCan(user, "records.edit");
  const opp = await db.opportunity.findFirst({
    where: { id: opportunityId, ...opportunityReadFilter(user) },
    select: { id: true, ownerId: true, accountId: true },
  });
  if (!opp) throw new AppError("NOT_FOUND", "That deal isn't available.");
  if (!canEditRecord(user, opp)) {
    throw new AppError("FORBIDDEN", "Only the deal owner or a manager can change its committee.");
  }
  return opp;
}

async function editableMember(user: SessionUser, memberId: string) {
  const db = tenantDb(user.organisationId);
  assertCan(user, "records.edit");
  const member = await db.committeeMember.findUnique({
    where: { id: memberId },
    select: MEMBER_FIELDS,
  });
  if (!member) throw new AppError("NOT_FOUND", "That committee member isn't available.");
  await editableDeal(user, member.opportunityId);
  return member;
}

/** Add a contact of the deal's account to its buying committee with a role (E3-02). */
export async function addCommitteeMember(
  user: SessionUser,
  opportunityId: string,
  raw: unknown,
): Promise<SavedMember> {
  const db = tenantDb(user.organisationId);
  const opp = await editableDeal(user, opportunityId);
  const data = parseInput(committeeAddSchema, raw);
  const contact = await db.contact.findFirst({
    where: { id: data.contactId, accountId: opp.accountId },
    select: { id: true },
  });
  if (!contact) {
    throw new AppError("VALIDATION", "Check the highlighted fields.", {
      contactId: "Pick a contact at this account.",
    });
  }
  try {
    const saved = await withAudit<SavedMember>(
      {
        actor: user,
        entity: "CommitteeMember",
        entityId: (m) => m.id,
        action: "CREATE",
        after: (m: SavedMember) => m,
      },
      () => db.committeeMember.create({ data: { ...data, opportunityId }, select: MEMBER_FIELDS }),
    );
    await recomputeOpportunity(db, opportunityId); // E4-02: the committee changed, so the score does
    return saved;
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      throw new AppError("CONFLICT", "That contact is already on this committee.", {
        contactId: "Already on this committee: change their role instead.",
      });
    }
    throw err;
  }
}

/** Change a member's role or engaged flag (E3-02). */
export async function updateCommitteeMember(
  user: SessionUser,
  memberId: string,
  raw: unknown,
): Promise<SavedMember> {
  const db = tenantDb(user.organisationId);
  const before = await editableMember(user, memberId);
  const data = parseInput(committeeUpdateSchema, raw);
  const saved = await withAudit<SavedMember>(
    {
      actor: user,
      entity: "CommitteeMember",
      entityId: memberId,
      action: "UPDATE",
      before,
      after: (m: SavedMember) => m,
    },
    () => db.committeeMember.update({ where: { id: memberId }, data, select: MEMBER_FIELDS }),
  );
  await recomputeOpportunity(db, before.opportunityId);
  return saved;
}

/** Take someone off the committee; the contact itself stays on the account (E3-02). */
export async function removeCommitteeMember(user: SessionUser, memberId: string): Promise<void> {
  const db = tenantDb(user.organisationId);
  const before = await editableMember(user, memberId);
  await withAudit(
    { actor: user, entity: "CommitteeMember", entityId: memberId, action: "DELETE", before },
    () => db.committeeMember.delete({ where: { id: memberId } }),
  );
  await recomputeOpportunity(db, before.opportunityId);
}

// ---------- Account plan and playbook (E3-04) ----------

export type SavedPlan = {
  objectives: string;
  strategy: string;
  playbook: PlaybookTask[];
  updatedAt: Date;
};

const ID = /^[\w-]{1,40}$/;

/**
 * The strategic account with its plan, if this user runs ABM ("abm.manage": admin, manager,
 * marketing) and may see it. Hidden, missing and Tier 3 accounts are NOT_FOUND so ids do not leak.
 */
async function plannableAccount(user: SessionUser, accountId: unknown) {
  const db = tenantDb(user.organisationId);
  assertCan(user, "abm.manage");
  if (typeof accountId !== "string" || !ID.test(accountId)) {
    throw new AppError("NOT_FOUND", "That account isn't available.");
  }
  const account = await db.account.findFirst({
    where: {
      AND: [accountReadFilter(user), { id: accountId, tier: { in: [...STRATEGIC_TIERS] } }],
    },
    select: {
      id: true,
      accountPlan: { select: { objectives: true, strategy: true, playbook: true } },
    },
  });
  if (!account) throw new AppError("NOT_FOUND", "That account isn't available.");
  const plan = account.accountPlan;
  return {
    id: account.id,
    plan: plan
      ? {
          objectives: plan.objectives,
          strategy: plan.strategy,
          playbook: parsePlaybook(plan.playbook),
        }
      : null,
  };
}

const PLAN_SELECT = { objectives: true, strategy: true, playbook: true, updatedAt: true } as const;

function toSaved(p: {
  objectives: string;
  strategy: string;
  playbook: unknown;
  updatedAt: Date;
}): SavedPlan {
  return {
    ...p,
    objectives: planText(p.objectives),
    strategy: planText(p.strategy),
    playbook: parsePlaybook(p.playbook),
  };
}

/** Save the account plan from the editor: objectives, strategy and the playbook (E3-04). */
export async function saveAccountPlan(
  user: SessionUser,
  accountId: string,
  raw: unknown,
): Promise<SavedPlan> {
  const db = tenantDb(user.organisationId);
  const account = await plannableAccount(user, accountId);
  const data = parseInput(accountPlanSchema, raw);
  return withAudit<SavedPlan>(
    {
      actor: user,
      entity: "AccountPlan",
      entityId: accountId,
      action: account.plan ? "UPDATE" : "CREATE",
      before: account.plan ?? undefined,
      after: (p: SavedPlan) => ({
        objectives: p.objectives,
        strategy: p.strategy,
        playbook: p.playbook,
      }),
    },
    async () =>
      toSaved(
        await db.accountPlan.upsert({
          where: { accountId },
          update: data,
          create: { accountId, ...data },
          select: PLAN_SELECT,
        }),
      ),
  );
}

/** Tick or untick one playbook task (E3-04). A stale toggle is a CONFLICT, never a wrong tick. */
export async function setPlaybookTaskDone(
  user: SessionUser,
  accountId: string,
  raw: unknown,
): Promise<SavedPlan> {
  const db = tenantDb(user.organisationId);
  const account = await plannableAccount(user, accountId);
  const data = parseInput(playbookToggleSchema, raw);
  const playbook = account.plan
    ? togglePlaybookTask(account.plan.playbook, data.index, data.task, data.done)
    : null;
  if (!account.plan || !playbook) {
    throw new AppError(
      "CONFLICT",
      "The playbook changed since you opened it. Refresh and try again.",
    );
  }
  return withAudit<SavedPlan>(
    {
      actor: user,
      entity: "AccountPlan",
      entityId: accountId,
      action: "UPDATE",
      before: { playbook: account.plan.playbook },
      after: (p: SavedPlan) => ({ playbook: p.playbook }),
    },
    async () =>
      toSaved(
        await db.accountPlan.update({
          where: { accountId },
          data: { playbook },
          select: PLAN_SELECT,
        }),
      ),
  );
}
