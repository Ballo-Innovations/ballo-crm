"use server";

// privacy module - server actions: the session user -> the checked, validated, audited write.

import { revalidatePath } from "next/cache";

import { getSessionUser, type SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse, type ErrorBody } from "@/lib/validation";

import { eraseAccount } from "@/modules/cims/mutations";

import {
  addDoNotContact,
  completeDataRequest,
  importDoNotContact,
  logDataRequest,
  refuseDataRequest,
  removeDoNotContact,
  setRetention,
} from "./mutations";

export type ActionResult<T> = { ok: true; data: T } | ({ ok: false } & ErrorBody);

async function run<T>(work: (user: SessionUser) => Promise<T>): Promise<ActionResult<T>> {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    const data = await work(user);
    revalidatePath("/settings");
    return { ok: true, data };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}

export async function addDoNotContactAction(input: Record<string, string>) {
  return run(async (user) => (await addDoNotContact(user, input)).id);
}

export async function importDoNotContactAction(text: string) {
  return run((user) => importDoNotContact(user, { text }));
}

export async function removeDoNotContactAction(id: string) {
  return run((user) => removeDoNotContact(user, { id }));
}

export async function setRetentionAction(input: Record<string, string>) {
  return run((user) => setRetention(user, input));
}

export async function logDataRequestAction(input: Record<string, string>) {
  return run(async (user) => (await logDataRequest(user, input)).id);
}

/** Done: an erase request about an account erases it here. */
export async function completeDataRequestAction(id: string, outcome?: string) {
  return run(
    async (user) =>
      (await completeDataRequest(user, { id, outcome }, { erase: eraseAccount })).status,
  );
}

export async function refuseDataRequestAction(id: string, outcome: string) {
  return run(async (user) => (await refuseDataRequest(user, { id, outcome })).status);
}
