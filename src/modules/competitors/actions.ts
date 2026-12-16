"use server";

// competitors module - Named competitors and battlecards on a deal (E15-07).
//
// Server actions: the session user -> the checked, validated, audited write in mutations.ts.

import { revalidatePath } from "next/cache";

import { getSessionUser, type SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse, type ErrorBody } from "@/lib/validation";

import {
  createCompetitor,
  setCompetitorActive,
  setDealCompetitors,
  updateCompetitor,
} from "./mutations";
import { competitorOptions, getDealCompetitors } from "./queries";
import type { CompetitorInput } from "./types";

export type ActionResult<T> = { ok: true; data: T } | ({ ok: false } & ErrorBody);

async function run<T>(
  work: (user: SessionUser) => Promise<T>,
  paths: string[] = [],
): Promise<ActionResult<T>> {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    const data = await work(user);
    for (const p of paths) revalidatePath(p);
    return { ok: true, data };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}

export async function createCompetitorAction(input: CompetitorInput) {
  return run((user) => createCompetitor(user, input), ["/pipeline/kit"]);
}

export async function updateCompetitorAction(id: string, input: CompetitorInput) {
  return run((user) => updateCompetitor(user, id, input), ["/pipeline/kit"]);
}

export async function setCompetitorActiveAction(id: string, active: boolean) {
  return run((user) => setCompetitorActive(user, id, active), ["/pipeline/kit"]);
}

export async function getDealCompetitorsAction(opportunityId: string) {
  return run((user) => getDealCompetitors(user, opportunityId));
}

export async function setDealCompetitorsAction(opportunityId: string, competitorIds: string[]) {
  return run((user) => setDealCompetitors(user, opportunityId, { competitorIds }), ["/pipeline"]);
}

export async function competitorOptionsAction() {
  return run((user) => competitorOptions(user));
}
