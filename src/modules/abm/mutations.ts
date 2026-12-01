// abm module - writes. Each takes the signed-in user explicitly so it can be tested against a
// real database; `actions.ts` wraps them as server actions with the session user.
// Order per AGENTS.md: role check -> zod parse -> withAudit.

import "server-only";

import { Prisma } from "@prisma/client";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { accountReadFilter, assertCan, canEditRecord } from "@/lib/rbac";
import { parseInput } from "@/lib/validation";
import { recomputeOpportunity } from "@/modules/intelligence/mutations";

import { committeeAddSchema, committeeUpdateSchema } from "./types";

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
  assertCan(user, "records.edit");
  const opp = await db.opportunity.findFirst({
    where: { id: opportunityId, account: accountReadFilter(user) },
    select: { id: true, ownerId: true, accountId: true },
  });
  if (!opp) throw new AppError("NOT_FOUND", "That deal isn't available.");
  if (!canEditRecord(user, opp)) {
    throw new AppError("FORBIDDEN", "Only the deal owner or a manager can change its committee.");
  }
  return opp;
}

async function editableMember(user: SessionUser, memberId: string) {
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
    await recomputeOpportunity(opportunityId); // E4-02: the committee changed, so the score does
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
  await recomputeOpportunity(before.opportunityId);
  return saved;
}

/** Take someone off the committee; the contact itself stays on the account (E3-02). */
export async function removeCommitteeMember(user: SessionUser, memberId: string): Promise<void> {
  const before = await editableMember(user, memberId);
  await withAudit(
    { actor: user, entity: "CommitteeMember", entityId: memberId, action: "DELETE", before },
    () => db.committeeMember.delete({ where: { id: memberId } }),
  );
  await recomputeOpportunity(before.opportunityId);
}
