"use server";

// leadalerts module - server actions (E13-48): a person's own alert choices.

import { getSessionUser, type SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse, type ErrorBody } from "@/lib/validation";

import { saveAlertPreferences } from "./mutations";
import { getAlertPreferences } from "./queries";

export type ActionResult<T> = { ok: true; data: T } | ({ ok: false } & ErrorBody);

async function run<T>(fn: (user: SessionUser) => Promise<T>): Promise<ActionResult<T>> {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    return { ok: true, data: await fn(user) };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}

export async function getAlertPreferencesAction() {
  return run((user) => getAlertPreferences(user));
}

export async function saveAlertPreferencesAction(raw: unknown) {
  return run((user) => saveAlertPreferences(user, raw));
}
