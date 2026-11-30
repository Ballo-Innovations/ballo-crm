"use server";

// engagement module - Engagement events (DC tours, demos, events) and the unified timeline.
// Owner: Dev C | Epic: E3 (docs/04-delivery/03-tickets.csv)
//
// Server actions: the session user -> the checked, validated, audited write in mutations.ts
// (requireCan("engagement.log") -> zod parse -> withAudit).

import { revalidatePath } from "next/cache";

import { getSessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse, type ErrorBody } from "@/lib/validation";

import { logEngagementEvent } from "./mutations";

export type ActionResult<T> = { ok: true; data: T } | ({ ok: false } & ErrorBody);

/** Logs a DC tour, demo, event or meeting and returns the account's new engagement score. */
export async function logEngagementAction(
  input: Record<string, string>,
): Promise<ActionResult<{ id: string; engagementScore: number }>> {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    const { event, engagementScore } = await logEngagementEvent(user, input);
    revalidatePath("/engagement");
    revalidatePath("/accounts");
    return { ok: true, data: { id: event.id, engagementScore } };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}
