"use server";

// assistant module - Brutus chat (E5-08).
//
// Server action: the session user -> the checked question -> an answer from their records.
// Read only, so there is nothing to audit.

import { getSessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse, type ErrorBody } from "@/lib/validation";

import { answerQuestion } from "./queries";
import { askInputSchema, type AskInput, type ChatAnswer } from "./types";

export type AskResult = { ok: true; data: ChatAnswer } | ({ ok: false } & ErrorBody);

/** The Brutus island: one question, answered from what the user may see. */
export async function askBrutusAction(input: AskInput): Promise<AskResult> {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    const { question, path, openId } = askInputSchema.parse(input);
    return { ok: true, data: await answerQuestion(user, question, { path, openId }) };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}
