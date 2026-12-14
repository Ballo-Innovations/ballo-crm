"use server";

// language module (E21-20) - server action: the session user chooses their language.

import { revalidatePath } from "next/cache";

import { getSessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse, type ErrorBody } from "@/lib/validation";

import { setMyLanguage } from "./mutations";
import type { LanguageCode } from "./types";

export type ActionResult<T> = { ok: true; data: T } | ({ ok: false } & ErrorBody);

export async function setMyLanguageAction(
  language: unknown,
): Promise<ActionResult<{ language: LanguageCode }>> {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    const data = await setMyLanguage(user, { language });
    // The shell is in the layout: every page shows the new language on its next render.
    revalidatePath("/", "layout");
    return { ok: true, data };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}
