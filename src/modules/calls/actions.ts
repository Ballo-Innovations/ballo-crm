"use server";

// calls module (E14-11) - server actions: the session user -> the checked read or write.

import { revalidatePath } from "next/cache";

import { getSessionUser, type SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse, type ErrorBody } from "@/lib/validation";

import { placeCall, refreshCall, saveVoicemailMessage, wrapUpCall } from "./mutations";
import { getCallList, getCallSettings } from "./queries";

export type ActionResult<T> = { ok: true; data: T } | ({ ok: false } & ErrorBody);

async function run<T>(
  work: (user: SessionUser) => Promise<T>,
  revalidate = false,
): Promise<ActionResult<T>> {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    const data = await work(user);
    if (revalidate) {
      for (const path of ["/accounts", "/leads", "/tasks", "/engagement"]) revalidatePath(path);
    }
    return { ok: true, data };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}

export async function placeCallAction(input: unknown) {
  return run((user) => placeCall(user, input), true);
}

export async function refreshCallAction(ref: unknown) {
  return run((user) => refreshCall(user, ref));
}

export async function wrapUpCallAction(input: unknown) {
  return run((user) => wrapUpCall(user, input), true);
}

export async function saveVoicemailMessageAction(message: string) {
  return run((user) => saveVoicemailMessage(user, { message }));
}

export async function callListAction(input: unknown) {
  return run((user) => getCallList(user, input));
}

export async function callSettingsAction() {
  return run((user) => getCallSettings(user));
}
