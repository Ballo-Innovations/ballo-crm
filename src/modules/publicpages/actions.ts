"use server";

// publicpages module - server actions (E21-12).

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";

import { getSessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse, type ErrorBody } from "@/lib/validation";
import { clientKey } from "@/modules/integrations/email-inbound/service";

import { draftPublicPage, savePublicPage, submitPublicPage } from "./mutations";
import { formFollowUp, type FormFollowUp } from "./queries";
import type { FormDraft, PublicResult } from "./types";

export type ActionResult<T> = { ok: true; data: T } | ({ ok: false } & ErrorBody);

/** Saves a form or booking page. ADMIN. */
export async function savePublicPageAction(raw: unknown): Promise<ActionResult<{ id: string }>> {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    const page = await savePublicPage(user, raw);
    revalidatePath("/leads");
    return { ok: true, data: { id: page.id } };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}

/** Drafts a form with Brutus from what it is for. ADMIN. Saves nothing. */
export async function draftPublicPageAction(
  raw: unknown,
): Promise<ActionResult<{ draft: FormDraft; source: "ai" | "template" }>> {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    return { ok: true, data: await draftPublicPage(user, raw) };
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
  visitor?: string,
): Promise<PublicResult> {
  try {
    return await submitPublicPage(orgSlug, pageSlug, raw, {
      clientKey: clientKey(await headers()),
      visitor: typeof visitor === "string" ? visitor : undefined,
    });
  } catch {
    return { ok: false, code: "INTERNAL", message: "That didn't go through. Try again shortly." };
  }
}

/** Lead capture: a form's leads still to follow up, and its last follow-up. ADMIN. */
export async function formFollowUpAction(pageId: unknown): Promise<ActionResult<FormFollowUp>> {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    if (typeof pageId !== "string" || !pageId) throw new AppError("VALIDATION", "Pick a form.");
    const data = await formFollowUp(user, pageId);
    if (!data) throw new AppError("NOT_FOUND", "That form isn't available.");
    return { ok: true, data };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}
