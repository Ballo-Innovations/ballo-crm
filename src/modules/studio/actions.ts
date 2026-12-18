"use server";

// studio module - Content studio's server actions: the session user -> the checked, validated,
// audited write in mutations.ts.

import { revalidatePath } from "next/cache";

import { getSessionUser, type SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse, type ErrorBody } from "@/lib/validation";

import {
  addToBrandKit,
  bringOver,
  createPlan,
  deletePlan,
  removeFromBrandKit,
  restorePlan,
  saveBrandProfile,
  savePlanItemAsTemplate,
  updatePlan,
} from "./mutations";

export type ActionResult<T> = { ok: true; data: T } | ({ ok: false } & ErrorBody);

async function run<T>(
  work: (user: SessionUser) => Promise<T>,
  paths: readonly string[] = ["/studio"],
): Promise<ActionResult<T>> {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    const data = await work(user);
    for (const path of paths) revalidatePath(path);
    return { ok: true, data };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}

export async function saveBrandProfileAction(input: unknown) {
  return run((user) => saveBrandProfile(user, input));
}

export async function addToBrandKitAction(input: unknown) {
  return run((user) => addToBrandKit(user, input));
}

export async function removeFromBrandKitAction(input: unknown) {
  return run((user) => removeFromBrandKit(user, input));
}

export async function createPlanAction(input: unknown) {
  return run((user) => createPlan(user, input));
}

export async function updatePlanAction(id: string, input: unknown) {
  return run((user) => updatePlan(user, id, input));
}

export async function deletePlanAction(id: string) {
  return run((user) => deletePlan(user, id));
}

export async function restorePlanAction(input: unknown) {
  return run((user) => restorePlan(user, input));
}

export async function savePlanItemAsTemplateAction(itemId: string) {
  return run((user) => savePlanItemAsTemplate(user, itemId), ["/studio", "/templates"]);
}

export async function bringOverAction(input: unknown) {
  return run((user) => bringOver(user, input), ["/studio", "/templates"]);
}
