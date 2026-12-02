"use server";

// pricing module - Pricing rules: tiers, term and volume discounts, bundles, setup fees (E15-03).
//
// Server actions: the session user -> the checked, validated, audited write in mutations.ts.

import { revalidatePath } from "next/cache";

import { getSessionUser, type SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse, type ErrorBody } from "@/lib/validation";

import { deletePriceRule, savePriceRule, setSetupFee } from "./mutations";
import { getProductPricing } from "./queries";

export type ActionResult<T> = { ok: true; data: T } | ({ ok: false } & ErrorBody);

async function run<T>(
  work: (user: SessionUser) => Promise<T>,
  changed = true,
): Promise<ActionResult<T>> {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    const data = await work(user);
    if (changed) revalidatePath("/settings");
    return { ok: true, data };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}

export async function getProductPricingAction(code: string) {
  return run((user) => getProductPricing(user, code), false);
}

export async function savePriceRuleAction(code: string, input: unknown) {
  return run(async (user) => (await savePriceRule(user, code, input)).id);
}

export async function deletePriceRuleAction(id: string) {
  return run((user) => deletePriceRule(user, id));
}

export async function setSetupFeeAction(code: string, input: Record<string, string>) {
  return run(async (user) => (await setSetupFee(user, code, input)).setupFee);
}
