"use server";

// leadgen module - the lead webhook receiver (E13-05): server actions for Settings, Integrations.
// The session user -> the checked, validated, audited write in mutations.ts and channels/store.ts.

import { revalidatePath } from "next/cache";

import { getSessionUser, type SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse, type ErrorBody } from "@/lib/validation";

import { disconnectChannel } from "../channels/store";
import { generateLeadSourceSecret, sendTestLeadWebhook } from "./mutations";

export type ActionResult<T> = { ok: true; data: T } | ({ ok: false } & ErrorBody);

async function run<T>(work: (user: SessionUser) => Promise<T>): Promise<ActionResult<T>> {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    const data = await work(user);
    revalidatePath("/settings");
    return { ok: true, data };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}

/** Make or replace a webhook source's own secret. The answer is its only showing. */
export async function generateLeadSourceSecretAction(input: { key: string }) {
  return run((user) => generateLeadSourceSecret(user, input));
}

/** "Send test webhook": a signed sample call through the real receiver. */
export async function sendTestLeadWebhookAction(input: { key: string }) {
  return run((user) => sendTestLeadWebhook(user, input));
}

/** Disconnect one channel account: revoked where possible, token deleted, sources stopped. */
export async function disconnectChannelAction(input: { id: string }) {
  return run((user) => disconnectChannel(user, input));
}
