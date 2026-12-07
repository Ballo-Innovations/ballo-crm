"use server";

// capture module - server actions (E21-09).

import { getSessionUser, type SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse, type ErrorBody } from "@/lib/validation";

import { draftCapture, saveCapture, transcribeVoiceNote } from "./mutations";

export type ActionResult<T> = { ok: true; data: T } | ({ ok: false } & ErrorBody);

async function run<T>(work: (user: SessionUser) => Promise<T>): Promise<ActionResult<T>> {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    return { ok: true, data: await work(user) };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}

export async function transcribeVoiceNoteAction(raw: unknown) {
  return run((user) => transcribeVoiceNote(user, raw));
}

export async function draftCaptureAction(raw: unknown) {
  return run((user) => draftCapture(user, raw));
}

export async function saveCaptureAction(raw: unknown) {
  return run((user) => saveCapture(user, raw));
}
