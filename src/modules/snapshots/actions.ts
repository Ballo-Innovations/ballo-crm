"use server";

// snapshots module - server actions (E17-04).

import { revalidatePath } from "next/cache";

import { getSessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse, type ErrorBody } from "@/lib/validation";

import { takeSnapshotNow } from "./mutations";

export type ActionResult<T> = { ok: true; data: T } | ({ ok: false } & ErrorBody);

export async function takeSnapshotAction(): Promise<ActionResult<{ id: string }>> {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    const s = await takeSnapshotNow(user);
    revalidatePath("/forecast");
    return { ok: true, data: { id: s.id } };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}
