"use server";

// targets module - server actions (E17-03).

import { revalidatePath } from "next/cache";

import { getSessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse, type ErrorBody } from "@/lib/validation";

import { setTarget } from "./mutations";

export type ActionResult<T> = { ok: true; data: T } | ({ ok: false } & ErrorBody);

export async function setTargetAction(input: unknown): Promise<ActionResult<null>> {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    await setTarget(user, input);
    revalidatePath("/forecast");
    revalidatePath("/dashboard/sales");
    return { ok: true, data: null };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}
