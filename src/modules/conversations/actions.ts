"use server";

// conversations module - server actions (E16-05). Thin: session, then the module's functions,
// which check the role, parse the input and audit. Saving a conversation is a route
// (`/recordings/upload`) because it carries a file.

import { revalidatePath } from "next/cache";

import { getSessionUser, type SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse, type ErrorBody } from "@/lib/validation";

import { confirmSummary, saveRecordingSettings } from "./mutations";
import { getConversation, listConversations } from "./queries";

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

export async function listConversationsAction(raw: unknown) {
  return run((user) => listConversations(user, raw));
}

export async function getConversationAction(eventId: string) {
  return run((user) => getConversation(user, eventId));
}

export async function confirmSummaryAction(raw: unknown) {
  return run(async (user) => {
    const out = await confirmSummary(user, raw);
    revalidatePath("/pipeline");
    revalidatePath("/accounts");
    return out;
  });
}

export async function saveRecordingSettingsAction(raw: unknown) {
  return run(async (user) => {
    const out = await saveRecordingSettings(user, raw);
    revalidatePath("/settings");
    return out;
  });
}
