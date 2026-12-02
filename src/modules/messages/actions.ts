"use server";

// messages module - server actions (E9-10). The session user -> the checked, validated, audited
// write in mutations.ts. Every action returns a result instead of throwing.

import { revalidatePath } from "next/cache";

import { getSessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { assertCan } from "@/lib/rbac";
import { errorResponse, parseInput, type ErrorBody } from "@/lib/validation";

import { markConversationRead, retryMessage, sendMessage } from "./mutations";
import { searchMessageContacts } from "./queries";
import { contactSearchSchema, type ContactChoice, type SendOutcome } from "./types";

export type ActionResult<T> = { ok: true; data: T } | ({ ok: false } & ErrorBody);

async function sessionUser() {
  const user = await getSessionUser();
  if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
  return user;
}

function revalidateMessages() {
  revalidatePath("/messages");
  revalidatePath("/accounts");
  revalidatePath("/engagement");
}

/** Sends an SMS, email or WhatsApp to a contact. A refused send comes back as status FAILED. */
export async function sendMessageAction(input: unknown): Promise<ActionResult<SendOutcome>> {
  try {
    const outcome = await sendMessage(await sessionUser(), input);
    revalidateMessages();
    return { ok: true, data: outcome };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}

/** Sends a failed message again. */
export async function retryMessageAction(eventId: string): Promise<ActionResult<SendOutcome>> {
  try {
    const outcome = await retryMessage(await sessionUser(), { eventId });
    revalidateMessages();
    return { ok: true, data: outcome };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}

/** Marks a conversation's replies as read. */
export async function markReadAction(contactId: string): Promise<ActionResult<{ marked: number }>> {
  try {
    const marked = await markConversationRead(await sessionUser(), { contactId });
    if (marked > 0) revalidatePath("/messages", "layout");
    return { ok: true, data: { marked } };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}

/** Contacts for the New message picker. */
export async function searchContactsAction(q: string): Promise<ActionResult<ContactChoice[]>> {
  try {
    const user = await sessionUser();
    assertCan(user, "records.view");
    const input = parseInput(contactSearchSchema, { q });
    return { ok: true, data: await searchMessageContacts(user, input.q) };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}
