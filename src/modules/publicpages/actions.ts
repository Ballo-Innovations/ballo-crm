"use server";

// publicpages module - server actions (E21-12).

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";

import { getSessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse, type ErrorBody } from "@/lib/validation";
import { clientKey } from "@/modules/integrations/email-inbound/service";

import { savePublicPage, submitPublicPage } from "./mutations";
import type { PublicResult } from "./types";

export type ActionResult<T> = { ok: true; data: T } | ({ ok: false } & ErrorBody);

/** Saves a form or booking page. ADMIN. */
export async function savePublicPageAction(raw: unknown): Promise<ActionResult<{ id: string }>> {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    const page = await savePublicPage(user, raw);
    revalidatePath("/settings");
    return { ok: true, data: { id: page.id } };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}

/** The public page's send button. No sign-in by design: see submitPublicPage. */
export async function submitPublicPageAction(
  orgSlug: string,
  pageSlug: string,
  raw: {
    answers?: Record<string, unknown>;
    consent?: boolean;
    startsAt?: string;
    website?: string;
  },
): Promise<PublicResult> {
  try {
    return await submitPublicPage(orgSlug, pageSlug, raw, {
      clientKey: clientKey(await headers()),
    });
  } catch {
    return { ok: false, code: "INTERNAL", message: "That didn't go through. Try again shortly." };
  }
}
