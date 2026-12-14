"use server";

// replydraft module - server action (E16-03). Read only: a draft is never sent from here.

import { getSessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse, type ErrorBody } from "@/lib/validation";

import { draftReply } from "./queries";
import type { DraftRequest, ReplyDraft } from "./types";

export type DraftResult = { ok: true; data: ReplyDraft } | ({ ok: false } & ErrorBody);

/** A reply drafted for the thread, for the rep to check, edit and send. */
export async function draftReplyAction(input: DraftRequest): Promise<DraftResult> {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    return { ok: true, data: await draftReply(user, input) };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}
