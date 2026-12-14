"use server";

// inbox module - server actions (E14-09, E21-11).

import { revalidatePath } from "next/cache";

import { getSessionUser, type SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse, type ErrorBody } from "@/lib/validation";

import {
  assignThread,
  claimThread,
  markReplying,
  saveResponseTime,
  setThreadClosed,
} from "./mutations";
import { getResponseTimes } from "./queries";

export type ActionResult<T> = { ok: true; data: T } | ({ ok: false } & ErrorBody);

async function run<T>(
  fn: (user: SessionUser) => Promise<T>,
  refresh = true,
): Promise<ActionResult<T>> {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    const data = await fn(user);
    if (refresh) revalidatePath("/messages");
    return { ok: true, data };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}

export async function claimThreadAction(contactId: string) {
  return run((user) => claimThread(user, { contactId }));
}

export async function assignThreadAction(contactId: string, assigneeId: string | null) {
  return run((user) => assignThread(user, { contactId, assigneeId }));
}

export async function setThreadClosedAction(contactId: string, closed: boolean) {
  return run((user) => setThreadClosed(user, { contactId, closed }));
}

export async function markReplyingAction(contactId: string, typing: boolean) {
  return run((user) => markReplying(user, { contactId, typing }), false);
}

export async function getResponseTimesAction(range: { from?: string; to?: string }) {
  return run((user) => getResponseTimes(user, range), false);
}

export async function saveResponseTimeAction(raw: unknown) {
  return run((user) => saveResponseTime(user, raw));
}
