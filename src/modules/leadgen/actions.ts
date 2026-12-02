"use server";

// leadgen module - server actions: the session user -> the checked, validated, audited write in
// mutations.ts. The review screen that calls them is E13-08.

import { revalidatePath } from "next/cache";

import { getSessionUser, type SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse, type ErrorBody } from "@/lib/validation";

import {
  acceptSuggestedLead,
  linkLeadIdentity,
  mergeSuggestedLead,
  rejectSuggestedLead,
  unlinkLeadIdentity,
} from "./mutations";

export type ActionResult<T> = { ok: true; data: T } | ({ ok: false } & ErrorBody);

async function run<T>(work: (user: SessionUser) => Promise<T>): Promise<ActionResult<T>> {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    const data = await work(user);
    revalidatePath("/leads");
    return { ok: true, data };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}

export async function acceptSuggestedLeadAction(leadId: string) {
  return run((user) => acceptSuggestedLead(user, leadId));
}

export async function rejectSuggestedLeadAction(leadId: string, input: { reason: string }) {
  return run((user) => rejectSuggestedLead(user, leadId, input));
}

export async function mergeSuggestedLeadAction(leadId: string, input: { intoLeadId: string }) {
  return run((user) => mergeSuggestedLead(user, leadId, input));
}

export async function linkLeadIdentityAction(
  leadId: string,
  input: { kind: string; value: string },
) {
  return run((user) => linkLeadIdentity(user, leadId, input));
}

export async function unlinkLeadIdentityAction(leadId: string, identityId: string) {
  return run((user) => unlinkLeadIdentity(user, leadId, identityId));
}
