"use server";

// briefing module - server actions (E21-05).

import { revalidatePath } from "next/cache";

import { getSessionUser, type SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse, type ErrorBody } from "@/lib/validation";

import { followUpTask, snoozeBriefingItem } from "./mutations";

export type ActionResult<T> = { ok: true; data: T } | ({ ok: false } & ErrorBody);

async function run<T>(work: (user: SessionUser) => Promise<T>): Promise<ActionResult<T>> {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    const data = await work(user);
    revalidatePath("/dashboard");
    return { ok: true, data };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}

export async function snoozeBriefingItemAction(input: { itemKey: string; for: "day" | "week" }) {
  return run(async (user) => {
    await snoozeBriefingItem(user, input);
    return null;
  });
}

export async function followUpTaskAction(input: { type: string; id: string; name: string }) {
  return run(async (user) => {
    await followUpTask(user, input);
    return null;
  });
}
