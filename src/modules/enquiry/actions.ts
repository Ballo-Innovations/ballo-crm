"use server";

// enquiry module - the call request confirmation's server actions (page review, option C). No
// sign-in by design: the signed token from the confirmation is the key, and the mutations limit
// each caller's changes instead of checking a role (src/modules/enquiry/mutations.ts).

import { headers } from "next/headers";

import { clientKey } from "@/modules/integrations/email-inbound/service";

import { cancelCallback, changeCallback, restoreCallback, saveCallbackNote } from "./mutations";
import type { CallbackResult } from "./types";

async function run(change: (key: string) => Promise<CallbackResult>): Promise<CallbackResult> {
  try {
    return await change(clientKey(await headers()));
  } catch {
    // Never show a database or config error to the public.
    return { ok: false, code: "INTERNAL", message: "That did not go through. Try again in a moment." };
  }
}

/** Adds, changes or (with an empty note) takes away the note for the caller. */
export async function saveCallbackNoteAction(token: string, note: string): Promise<CallbackResult> {
  return run((key) => saveCallbackNote(token, { note }, { clientKey: key }));
}

/** A new number, name or time for the same call. */
export async function changeCallbackAction(
  token: string,
  input: Record<string, string>,
): Promise<CallbackResult> {
  return run((key) => changeCallback(token, input, { clientKey: key }));
}

export async function cancelCallbackAction(token: string): Promise<CallbackResult> {
  return run((key) => cancelCallback(token, { clientKey: key }));
}

/** Undo a cancellation, or ask for the call again. */
export async function restoreCallbackAction(token: string): Promise<CallbackResult> {
  return run((key) => restoreCallback(token, { clientKey: key }));
}
