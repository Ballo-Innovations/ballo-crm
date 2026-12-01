"use server";

// intelligence module - Scoring, grading, recommender, insights, LLM narration.
// Owner: Dev B | Epic: E4, E5 (docs/04-delivery/03-tickets.csv)
//
// Server actions: the session user -> the checked, audited write in mutations.ts.

import { revalidatePath } from "next/cache";

import { getSessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse, type ErrorBody } from "@/lib/validation";

import { generatePlaybook, regenerateRecommendations, setInsightDismissed } from "./mutations";

export type ActionResult<T> = { ok: true; data: T } | ({ ok: false } & ErrorBody);

/** Account 360, "Regenerate": fresh words for the account's recommendations (MANAGER, ADMIN). */
export async function regenerateRecommendationsAction(
  accountId: string,
): Promise<ActionResult<{ count: number; ai: number }>> {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    const cards = await regenerateRecommendations(user, accountId);
    revalidatePath("/accounts");
    return {
      ok: true,
      data: { count: cards.length, ai: cards.filter((c) => c.narrativeSource === "ai").length },
    };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}

/** The insights feed: dismiss an insight for everyone, or bring it back (Undo). */
export async function dismissInsightAction(
  id: string,
  dismissed = true,
): Promise<ActionResult<{ id: string; dismissed: boolean }>> {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    const data = await setInsightDismissed(user, id, dismissed);
    revalidatePath("/intelligence");
    revalidatePath("/dashboard");
    return { ok: true, data };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}

/** ABM account plan, "Generate from deal gaps": playbook tasks from the deals' next best actions. */
export async function generatePlaybookAction(
  accountId: string,
): Promise<ActionResult<{ added: number; total: number }>> {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    const data = await generatePlaybook(user, accountId);
    revalidatePath("/accounts");
    return { ok: true, data };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}
