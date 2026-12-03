"use server";

// pipeline module - Leads, opportunities, stages, Kanban.
// Owner: Dev A | Epic: E1 (docs/04-delivery/03-tickets.csv)
//
// Server actions: the session user -> the checked, validated, audited write in mutations.ts.

import { revalidatePath } from "next/cache";

import { getSessionUser, type SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse, type ErrorBody } from "@/lib/validation";

import {
  changeOpportunityStage,
  convertLead,
  createLead,
  createOpportunity,
  logActivity,
  nurtureLead,
  resumeLead,
  saveStageSettings,
  updateLead,
  updateOpportunity,
} from "./mutations";

export type ActionResult<T> = { ok: true; data: T } | ({ ok: false } & ErrorBody);

async function run<T>(work: (user: SessionUser) => Promise<T>): Promise<ActionResult<T>> {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    const data = await work(user);
    revalidatePath("/leads");
    revalidatePath("/pipeline");
    return { ok: true, data };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}

export async function createLeadAction(input: Record<string, string>) {
  return run(async (user) => (await createLead(user, input)).id);
}

export async function updateLeadAction(leadId: string, input: Record<string, string>) {
  return run(async (user) => (await updateLead(user, leadId, input)).id);
}

/** Parks a lead until a revisit date (E14-08). */
export async function nurtureLeadAction(leadId: string, input: Record<string, string>) {
  return run(async (user) => (await nurtureLead(user, leadId, input)).id);
}

/** Brings a nurtured lead back now (E14-08). */
export async function resumeLeadAction(leadId: string) {
  return run(async (user) => (await resumeLead(user, leadId)).id);
}

export async function createOpportunityAction(input: Record<string, string>) {
  return run(async (user) => (await createOpportunity(user, input)).id);
}

export async function updateOpportunityAction(id: string, input: Record<string, string>) {
  return run(async (user) => (await updateOpportunity(user, id, input)).id);
}

export async function changeStageAction(
  id: string,
  input: { stage: string; lostReason?: string; lostNote?: string; lostToCompetitorId?: string },
) {
  return run(async (user) => {
    const o = await changeOpportunityStage(user, id, input);
    return { id: o.id, stage: o.stage };
  });
}

export async function logActivityAction(opportunityId: string, input: Record<string, string>) {
  return run(async (user) => (await logActivity(user, opportunityId, input)).id);
}

/**
 * Settings, Pipeline stages (E12-18): saves through the same checked, audited write as
 * onboarding. Stage names and scores show on every screen, so everything is read again.
 */
export async function saveStageSettingsAction(input: unknown) {
  const result = await run(async (user) => Object.values(await saveStageSettings(user, input)));
  if (result.ok) revalidatePath("/", "layout");
  return result;
}

export async function convertLeadAction(leadId: string, input: Record<string, string>) {
  return run((user) => convertLead(user, leadId, input));
}
