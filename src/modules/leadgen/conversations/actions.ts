"use server";

// leadgen conversations (E13-47) - server actions for the conversation panel: the session user
// -> the checked, validated, audited write in mutations.ts.

import { revalidatePath } from "next/cache";

import { getSessionUser, type SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse, parseInput, type ErrorBody } from "@/lib/validation";

import { retryLeadMessage, replyToLead } from "./mutations";
import { getLeadConversation, listAccountConversationLeads } from "./queries";
import { accountIdSchema, leadIdSchema, type ConversationView, type ReplyOutcome } from "./types";

export type ActionResult<T> = { ok: true; data: T } | ({ ok: false } & ErrorBody);

async function run<T>(
  work: (user: SessionUser) => Promise<T>,
  changed = true,
): Promise<ActionResult<T>> {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    const data = await work(user);
    if (changed) revalidatePath("/leads");
    return { ok: true, data };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}

/** The lead's thread and reply state; polled by the open panel for new messages. */
export async function getLeadConversationAction(
  input: unknown,
): Promise<ActionResult<ConversationView>> {
  return run(async (user) => {
    const { leadId } = parseInput(leadIdSchema, input);
    const view = await getLeadConversation(user, leadId);
    if (!view) throw new AppError("NOT_FOUND", "That lead isn't available.");
    return view;
  }, false);
}

export async function listAccountConversationsAction(
  input: unknown,
): Promise<ActionResult<{ id: string; company: string; contactName: string }[]>> {
  return run(
    (user) => listAccountConversationLeads(user, parseInput(accountIdSchema, input).accountId),
    false,
  );
}

export async function replyToLeadAction(input: unknown): Promise<ActionResult<ReplyOutcome>> {
  return run((user) => replyToLead(user, input));
}

export async function retryLeadMessageAction(input: unknown): Promise<ActionResult<ReplyOutcome>> {
  return run((user) => retryLeadMessage(user, input));
}
