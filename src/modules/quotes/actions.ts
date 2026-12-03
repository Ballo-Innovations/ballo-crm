"use server";

// quotes module - Quotes: build from the catalogue, send, and track to accepted (E15-04).
//
// Server actions: the session user -> the checked, validated, audited write in mutations.ts.
// The buyer's decision has no session: the link's token is the key.

import { revalidatePath } from "next/cache";

import { getSessionUser, type SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse, type ErrorBody } from "@/lib/validation";

import {
  createQuote,
  decideQuote,
  deleteQuote,
  reviseQuote,
  sendQuote,
  updateQuote,
} from "./mutations";
import { getQuotePanel } from "./queries";
import type { QuoteInput } from "./types";

export type ActionResult<T> = { ok: true; data: T } | ({ ok: false } & ErrorBody);

async function run<T>(
  work: (user: SessionUser) => Promise<T>,
  changed = true,
): Promise<ActionResult<T>> {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    const data = await work(user);
    if (changed) revalidatePath("/pipeline");
    return { ok: true, data };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}

export async function getQuotePanelAction(opportunityId: string) {
  return run((user) => getQuotePanel(user, opportunityId), false);
}

export async function createQuoteAction(opportunityId: string, input: QuoteInput) {
  return run((user) => createQuote(user, opportunityId, input));
}

export async function updateQuoteAction(id: string, input: QuoteInput) {
  return run((user) => updateQuote(user, id, input));
}

export async function deleteQuoteAction(id: string) {
  return run((user) => deleteQuote(user, id));
}

export async function reviseQuoteAction(id: string) {
  return run((user) => reviseQuote(user, id));
}

export async function sendQuoteAction(
  id: string,
  input: { channel: string; contactId?: string; subject?: string; message?: string },
) {
  return run((user) => sendQuote(user, id, input));
}

/** The buyer's answer on /quote/[token]. No revalidation: the page shows its own thank-you. */
export async function decideQuoteAction(input: {
  token: string;
  decision: "ACCEPT" | "DECLINE";
  name: string;
  reason?: string;
}): Promise<ActionResult<{ status: string }>> {
  try {
    const data = await decideQuote(input);
    return { ok: true, data: { status: data.status } };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}
