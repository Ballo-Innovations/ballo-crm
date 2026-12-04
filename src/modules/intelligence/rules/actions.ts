"use server";

// intelligence module, rules - each organisation's own cross-sell rules (E12-20).
//
// Server actions: the session user -> the checked, validated, audited write in mutations.ts.
// A rule changes what Account 360, the whitespace matrix and the insights show, so every
// screen is refreshed after a change.

import { revalidatePath } from "next/cache";

import { getSessionUser, type SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse, type ErrorBody } from "@/lib/validation";

import { createRule, setRuleEnabled, updateRule } from "./mutations";
import type { RuleRow } from "./types";

export type ActionResult<T> = { ok: true; data: T } | ({ ok: false } & ErrorBody);

async function run<T>(work: (user: SessionUser) => Promise<T>): Promise<ActionResult<T>> {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    const data = await work(user);
    revalidatePath("/", "layout");
    return { ok: true, data };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}

export async function createRuleAction(input: unknown): Promise<ActionResult<RuleRow>> {
  return run((user) => createRule(user, input));
}

export async function updateRuleAction(id: string, input: unknown): Promise<ActionResult<RuleRow>> {
  return run((user) => updateRule(user, id, input));
}

export async function setRuleEnabledAction(
  id: string,
  enabled: boolean,
): Promise<ActionResult<RuleRow>> {
  return run((user) => setRuleEnabled(user, id, enabled));
}
