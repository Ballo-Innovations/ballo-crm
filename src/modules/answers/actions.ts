"use server";

// answers module - server actions (E16-02).

import { revalidatePath } from "next/cache";

import { getSessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse, type ErrorBody } from "@/lib/validation";

import { resolveGap } from "./mutations";

export type ActionResult<T> = { ok: true; data: T } | ({ ok: false } & ErrorBody);

/** Marks a question as answered in the knowledge base. */
export async function resolveGapAction(id: string): Promise<ActionResult<{ id: string }>> {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    const gap = await resolveGap(user, { id });
    revalidatePath("/products");
    return { ok: true, data: { id: gap.id } };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}
