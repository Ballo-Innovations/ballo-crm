"use server";

// abm module - Buying committees, account plans, playbooks.
// Owner: Dev C | Epic: E3 (docs/04-delivery/03-tickets.csv)
//
// Server actions: the session user -> the checked, validated, audited write in mutations.ts.

import { revalidatePath } from "next/cache";

import { getSessionUser, type SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse, type ErrorBody } from "@/lib/validation";

import { addCommitteeMember, removeCommitteeMember, updateCommitteeMember } from "./mutations";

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
