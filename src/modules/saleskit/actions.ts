"use server";

// saleskit module - the deal's Sales kit tab and the Kit library (page review, 16 Dec 2026).
//
// Server actions: the session user -> the checked, validated, audited writes in mutations.ts
// (and in the competitors, playbook and materials modules, which keep their own actions).

import { revalidatePath } from "next/cache";

import { getSessionUser, type SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse, type ErrorBody } from "@/lib/validation";

import { answerGap, createBattlecardOnDeal } from "./mutations";
import { getBattlecard, getDealKit } from "./queries";
import type { AnswerGapInput, BattlecardOnDealInput } from "./types";

export type ActionResult<T> = { ok: true; data: T } | ({ ok: false } & ErrorBody);

/** The Kit library's page, refreshed after a change to the kit. */
const KIT_PATH = "/pipeline/kit";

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

export async function getDealKitAction(opportunityId: string) {
  return run((user) => getDealKit(user, opportunityId));
}

export async function getBattlecardAction(id: string) {
  return run((user) => getBattlecard(user, id));
}

export async function createBattlecardOnDealAction(
  opportunityId: string,
  input: BattlecardOnDealInput,
) {
  return run((user) => createBattlecardOnDeal(user, opportunityId, input), [KIT_PATH, "/pipeline"]);
}

export async function answerGapAction(input: AnswerGapInput) {
  return run((user) => answerGap(user, input), [KIT_PATH, "/products"]);
}
