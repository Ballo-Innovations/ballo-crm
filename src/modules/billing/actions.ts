"use server";

// billing module - paying for a plan (E12-10).
//
// Server actions: the session user -> the checked, validated, audited write in mutations.ts.

import { revalidatePath } from "next/cache";

import { getSessionUser, type SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse, type ErrorBody } from "@/lib/validation";

import { changePlan, checkPayment, startPayment, type PlanChangeResult } from "./mutations";
import type { PaymentOutcome } from "./types";

export type ActionResult<T> = { ok: true; data: T } | ({ ok: false } & ErrorBody);

async function run<T>(
  work: (user: SessionUser) => Promise<T>,
  changed: (data: T) => boolean = () => true,
): Promise<ActionResult<T>> {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    const data = await work(user);
    // Paying can lift read-only, which every page's banner shows. A check that finds the
    // payment still waiting changes nothing, so the page is not refreshed every few seconds.
    if (changed(data)) revalidatePath("/", "layout");
    return { ok: true, data };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}

export async function startPaymentAction(input: {
  plan: string;
  phone: string;
}): Promise<ActionResult<PaymentOutcome>> {
  return run((user) => startPayment(user, input));
}

export async function checkPaymentAction(id: string): Promise<ActionResult<PaymentOutcome>> {
  return run(
    (user) => checkPayment(user, id),
    (data) => data.status !== "PENDING",
  );
}

export async function changePlanAction(plan: string): Promise<ActionResult<PlanChangeResult>> {
  return run((user) => changePlan(user, { plan }));
}
