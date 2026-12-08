"use server";

// abm module - Buying committees, account plans, playbooks.
// Owner: Dev C | Epic: E3 (docs/04-delivery/03-tickets.csv)
//
// Server actions: the session user -> the checked, validated, audited write in mutations.ts.

import { revalidatePath } from "next/cache";

import { getSessionUser, type SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse, type ErrorBody } from "@/lib/validation";

import {
  addCommitteeMember,
  removeCommitteeMember,
  saveAccountPlan,
  setPlaybookTaskDone,
  updateCommitteeMember,
  type SavedPlan,
} from "./mutations";
import { draftBriefMessage, getMemberBrief } from "./briefs";
import type { BriefDraft, MemberBriefView } from "./types";

export type ActionResult<T> = { ok: true; data: T } | ({ ok: false } & ErrorBody);

async function run<T>(work: (user: SessionUser) => Promise<T>): Promise<ActionResult<T>> {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    const data = await work(user);
    // The committee shows in the deal drawer and in the ABM tab's account drawer.
    revalidatePath("/pipeline");
    revalidatePath("/accounts");
    return { ok: true, data };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}

export async function addCommitteeMemberAction(
  opportunityId: string,
  input: Record<string, string>,
): Promise<ActionResult<string>> {
  return run(async (user) => (await addCommitteeMember(user, opportunityId, input)).id);
}

export async function updateCommitteeMemberAction(
  memberId: string,
  input: Record<string, string>,
): Promise<ActionResult<string>> {
  return run(async (user) => (await updateCommitteeMember(user, memberId, input)).id);
}

export async function removeCommitteeMemberAction(memberId: string): Promise<ActionResult<null>> {
  return run(async (user) => {
    await removeCommitteeMember(user, memberId);
    return null;
  });
}

/** Save the account plan editor (E3-04). */
export async function saveAccountPlanAction(
  accountId: string,
  input: unknown,
): Promise<ActionResult<SavedPlan>> {
  return run((user) => saveAccountPlan(user, accountId, input));
}

/** Tick or untick a playbook task (E3-04). */
export async function setPlaybookTaskDoneAction(
  accountId: string,
  input: unknown,
): Promise<ActionResult<SavedPlan>> {
  return run((user) => setPlaybookTaskDone(user, accountId, input));
}

/** One committee member's role brief (what to say, questions, proof material). A read. */
export async function getMemberBriefAction(
  memberId: string,
): Promise<ActionResult<MemberBriefView>> {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    return { ok: true, data: await getMemberBrief(user, memberId) };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}

/** A short message to a committee member, written to their role (Brutus, or the template). */
export async function draftBriefMessageAction(
  memberId: string,
  input: unknown,
): Promise<ActionResult<BriefDraft>> {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    return { ok: true, data: await draftBriefMessage(user, memberId, input) };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}
