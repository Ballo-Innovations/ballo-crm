"use server";

// notifications module - the bell's server actions: the session user -> the checked, audited
// write in mutations.ts. Every signed-in role may manage their own notifications.

import { getSessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse, type ErrorBody } from "@/lib/validation";

import { markAllNotificationsRead, markNotificationRead } from "./mutations";

export type ActionResult<T> = { ok: true; data: T } | ({ ok: false } & ErrorBody);

export async function markNotificationReadAction(id: string): Promise<ActionResult<null>> {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    await markNotificationRead(user, id);
    return { ok: true, data: null };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}

export async function markAllNotificationsReadAction(): Promise<ActionResult<{ count: number }>> {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    return { ok: true, data: { count: await markAllNotificationsRead(user) } };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}
