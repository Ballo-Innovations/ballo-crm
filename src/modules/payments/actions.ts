"use server";

// payments module - server actions (E21-15).

import { revalidatePath } from "next/cache";

import { getSessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse } from "@/lib/validation";

import {
  checkCollection,
  createPledge,
  deleteManualPayment,
  deletePledge,
  recordPayment,
  requestCollection,
  setPledgeStatus,
  updatePledge,
} from "./mutations";

async function run<T>(
  work: (user: NonNullable<Awaited<ReturnType<typeof getSessionUser>>>) => Promise<T>,
  refresh = true,
) {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    const data = await work(user);
    if (refresh) {
      revalidatePath("/payments");
      revalidatePath("/invoices");
    }
    return { ok: true as const, data };
  } catch (err) {
    return { ok: false as const, ...errorResponse(err).body };
  }
}

export async function createPledgeAction(input: unknown) {
  return run(async (user) => (await createPledge(user, input)).id);
}

export async function updatePledgeAction(id: string, input: unknown) {
  return run(async (user) => (await updatePledge(user, id, input)).id);
}

export async function setPledgeStatusAction(id: string, status: string) {
  return run(async (user) => (await setPledgeStatus(user, id, status)).status);
}

export async function deletePledgeAction(id: string) {
  return run((user) => deletePledge(user, id));
}

export async function requestCollectionAction(input: unknown) {
  return run((user) => requestCollection(user, input));
}

/** Asked every few seconds while a request waits; the lists refresh once it settles. */
export async function checkCollectionAction(id: string) {
  const result = await run((user) => checkCollection(user, id), false);
  if (result.ok && result.data.status !== "PENDING") {
    revalidatePath("/payments");
    revalidatePath("/invoices");
  }
  return result;
}

export async function recordPaymentAction(input: unknown) {
  return run((user) => recordPayment(user, input));
}

export async function deleteManualPaymentAction(id: string) {
  return run((user) => deleteManualPayment(user, id));
}
