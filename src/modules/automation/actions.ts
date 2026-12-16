"use server";

// automation module - Workflow automation, when this happens do that (E14-05).
//
// Server actions: the session user -> the checked, validated, audited write in mutations.ts.

import { revalidatePath } from "next/cache";

import { getSessionUser, type SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse, type ErrorBody } from "@/lib/validation";

import {
  addAllPresetRules,
  addPresetRule,
  createRule,
  deleteRule,
  draftRuleFromWords,
  setRuleEnabled,
  updateRule,
} from "./mutations";
import { listRuleRuns } from "./queries";

export type ActionResult<T> = { ok: true; data: T } | ({ ok: false } & ErrorBody);

async function run<T>(
  work: (user: SessionUser) => Promise<T>,
  changed = true,
): Promise<ActionResult<T>> {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    const data = await work(user);
    if (changed) {
      revalidatePath("/automations");
      revalidatePath("/settings");
    }
    return { ok: true, data };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}

export async function createRuleAction(input: unknown) {
  return run(async (user) => (await createRule(user, input)).id);
}

export async function updateRuleAction(id: string, input: unknown) {
  return run(async (user) => (await updateRule(user, id, input)).id);
}

export async function setRuleEnabledAction(id: string, enabled: boolean) {
  return run(async (user) => (await setRuleEnabled(user, id, enabled)).enabled);
}

export async function deleteRuleAction(id: string) {
  return run((user) => deleteRule(user, id));
}

/** The organisation's ready-made rules not there yet, all at once, switched off. */
export async function addStarterRulesAction() {
  return run((user) => addAllPresetRules(user));
}

/** Page review: one ready-made rule, by its key, switched off. */
export async function addPresetRuleAction(key: string) {
  return run(async (user) => {
    const rule = await addPresetRule(user, key);
    return { id: rule.id, name: rule.name };
  });
}

export async function listRuleRunsAction(id: string) {
  return run((user) => listRuleRuns(user, id), false);
}

/** E21-07: Brutus drafts a rule from a sentence; nothing is saved. */
export async function draftRuleAction(input: unknown) {
  return run((user) => draftRuleFromWords(user, input), false);
}
