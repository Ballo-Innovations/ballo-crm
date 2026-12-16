"use server";

// playbook module - Objection answers and discovery guides (E15-08).
//
// Server actions: the session user -> the checked, validated, audited write in mutations.ts.

import { revalidatePath } from "next/cache";

import { getSessionUser, type SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse, type ErrorBody } from "@/lib/validation";

import {
  clearDiscoveryAnswer,
  createObjection,
  deleteObjection,
  saveDiscoveryAnswer,
  saveGuide,
  updateObjection,
} from "./mutations";
import { getDealDiscovery, searchObjections } from "./queries";
import type { GuideInput, ObjectionInput } from "./types";

export type ActionResult<T> = { ok: true; data: T } | ({ ok: false } & ErrorBody);

async function run<T>(work: (user: SessionUser) => Promise<T>): Promise<ActionResult<T>> {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    return { ok: true, data: await work(user) };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}

export async function createObjectionAction(input: ObjectionInput) {
  return run(async (user) => {
    const saved = await createObjection(user, input);
    revalidatePath("/pipeline/kit");
    return saved;
  });
}

export async function updateObjectionAction(id: string, input: ObjectionInput) {
  return run(async (user) => {
    const saved = await updateObjection(user, id, input);
    revalidatePath("/pipeline/kit");
    return saved;
  });
}

export async function deleteObjectionAction(id: string) {
  return run(async (user) => {
    const done = await deleteObjection(user, id);
    revalidatePath("/pipeline/kit");
    return done;
  });
}

export async function saveGuideAction(input: GuideInput) {
  return run(async (user) => {
    const saved = await saveGuide(user, input);
    revalidatePath("/pipeline/kit");
    return saved;
  });
}

export async function getDealDiscoveryAction(opportunityId: string) {
  return run((user) => getDealDiscovery(user, opportunityId));
}

export async function saveDiscoveryAnswerAction(
  opportunityId: string,
  input: { question: string; answer: string; guideId?: string | null },
) {
  return run((user) => saveDiscoveryAnswer(user, opportunityId, input));
}

export async function clearDiscoveryAnswerAction(opportunityId: string, question: string) {
  return run((user) => clearDiscoveryAnswer(user, opportunityId, question));
}

export async function searchObjectionsAction(query: string, opportunityId?: string | null) {
  return run((user) => searchObjections(user, { query, opportunityId }));
}
