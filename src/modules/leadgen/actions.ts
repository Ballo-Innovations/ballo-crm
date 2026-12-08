"use server";

// leadgen module - server actions: the session user -> the checked, validated, audited write in
// mutations.ts. The review screen that calls them is E13-08.

import { revalidatePath } from "next/cache";

import { getSessionUser, requireRole, type SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse, type ErrorBody } from "@/lib/validation";

import {
  acceptSuggestedLead,
  linkLeadIdentity,
  mergeSuggestedLead,
  rejectSuggestedLead,
  restoreRejectedLead,
  reviewSuggestedLeads,
  runLeadSourceNow,
  runProspectorNow,
  unlinkLeadIdentity,
  updateLeadSource,
} from "./mutations";
import type { ProspectorRun } from "./mutations";
import { searchMergeTargets } from "./queries";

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

export async function restoreRejectedLeadAction(leadId: string) {
  return run((user) => restoreRejectedLead(user, leadId));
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

export async function reviewSuggestedLeadsAction(input: {
  action: "accept" | "reject";
  ids: string[];
  reason?: string;
}) {
  return run((user) => reviewSuggestedLeads(user, input));
}

/** The merge picker's search: open leads the user may merge this one into (a read). */
export async function searchMergeTargetsAction(leadId: string, q: string) {
  return read((user) => searchMergeTargets(user, leadId, String(q ?? "")));
}

/** A read: signed in, no revalidation. */
async function read<T>(work: (user: SessionUser) => Promise<T>): Promise<ActionResult<T>> {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    return { ok: true, data: await work(user) };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}

// ---------- Settings, Lead sources (E13-09) ----------

function runSettings<T>(work: (user: SessionUser) => Promise<T>) {
  return run(async (user) => {
    const out = await work(user);
    revalidatePath("/settings");
    return out;
  });
}

export async function updateLeadSourceAction(
  key: string,
  input: {
    enabled?: boolean;
    intervalMinutes?: number | string | null;
    threshold?: number | string;
    config?: Record<string, string | boolean>;
  },
) {
  return runSettings((user) => updateLeadSource(user, key, input));
}

export async function runLeadSourceNowAction(key: string) {
  return runSettings((user) => runLeadSourceNow(user, { key }));
}

// ---------- The AI prospector (E13-33) ----------

/** "Search now" on the Suggested tab: runs the AI prospector for the user's organisation. */
export async function runProspectorNowAction(): Promise<ActionResult<ProspectorRun>> {
  try {
    const user = await requireRole(["ADMIN", "MANAGER"]);
    const data = await runProspectorNow(user, {});
    revalidatePath("/leads");
    return { ok: true, data };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}
