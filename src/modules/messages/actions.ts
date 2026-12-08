"use server";

// messages module - server actions (E9-10). The session user -> the checked, validated, audited
// write in mutations.ts. Every action returns a result instead of throwing.

import { revalidatePath } from "next/cache";

import { getSessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { assertCan } from "@/lib/rbac";
import { errorResponse, parseInput, type ErrorBody } from "@/lib/validation";

import { draftLeadMessage, leadThread, type LeadThread } from "./lead-reach";
import {
  addMessageContact,
  markConversationRead,
  retryMessage,
  sendBulkMessage,
  sendMessage,
} from "./mutations";
import {
  listAudience,
  searchAccountOptions,
  searchMessageContacts,
  searchMessageLeads,
} from "./queries";
import {
  accountSearchSchema,
  audienceQuerySchema,
  type AudienceMember,
  type BulkOutcome,
  contactSearchSchema,
  type AccountOption,
  type PickerResults,
  type SendOutcome,
} from "./types";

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

/** Contacts, and leads to open, for the New message picker. */
export async function searchContactsAction(q: string): Promise<ActionResult<PickerResults>> {
  try {
    const user = await sessionUser();
    assertCan(user, "records.view");
    const input = parseInput(contactSearchSchema, { q });
    const [contacts, leads] = await Promise.all([
      searchMessageContacts(user, input.q),
      // the leads list is a hint under the contacts: a failure must not hide the contacts
      searchMessageLeads(user, input.q).catch(() => []),
    ]);
    return { ok: true, data: { contacts, leads } };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}

/** Accounts the user may add a contact to, for the picker's form. */
export async function searchAccountsAction(q: string): Promise<ActionResult<AccountOption[]>> {
  try {
    const user = await sessionUser();
    const input = parseInput(accountSearchSchema, { q });
    return { ok: true, data: await searchAccountOptions(user, input.q) };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}

/** Adds a contact from the picker and returns its id, to open the conversation. */
export async function addContactAction(input: unknown): Promise<ActionResult<{ id: string }>> {
  try {
    const out = await addMessageContact(await sessionUser(), input);
    revalidatePath("/accounts");
    return { ok: true, data: out };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}

/** Who the compose flow's message can go to, for the chosen audience and channel. */
export async function listAudienceAction(input: unknown): Promise<ActionResult<AudienceMember[]>> {
  try {
    const user = await sessionUser();
    assertCan(user, "records.view");
    return { ok: true, data: await listAudience(user, parseInput(audienceQuerySchema, input)) };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}

/** Sends one composed message to every picked contact or lead. */
export async function sendBulkAction(input: unknown): Promise<ActionResult<BulkOutcome>> {
  try {
    const outcome = await sendBulkMessage(await sessionUser(), input);
    revalidateMessages();
    revalidatePath("/leads");
    return { ok: true, data: outcome };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}

const leadIdOf = (v: unknown) => {
  if (typeof v !== "string" || !v || v.length > 64)
    throw new AppError("VALIDATION", "Pick a lead.");
  return v;
};
const channelOf = (v: unknown) => {
  if (v !== "sms" && v !== "email" && v !== "whatsapp")
    throw new AppError("VALIDATION", "Pick SMS, email or WhatsApp.");
  return v;
};

/** Leads drawer, Reach out: the lead's channels and its messages. */
export async function leadThreadAction(leadId: unknown): Promise<ActionResult<LeadThread>> {
  try {
    return { ok: true, data: await leadThread(await sessionUser(), leadIdOf(leadId)) };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}

/** Leads drawer, Reach out: a message drafted for the lead, ready to send as it is. */
export async function draftLeadMessageAction(input: {
  leadId?: unknown;
  channel?: unknown;
  regenerate?: unknown;
}): Promise<ActionResult<{ subject: string; body: string; ai: boolean }>> {
  try {
    const data = await draftLeadMessage(
      await sessionUser(),
      leadIdOf(input.leadId),
      channelOf(input.channel),
      input.regenerate === true,
    );
    return { ok: true, data };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}
