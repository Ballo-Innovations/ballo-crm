"use server";

// integrations module - Adapter interfaces, registry, mocks.
// Owner: Dev C | Epic: E9 (docs/04-delivery/03-tickets.csv)
//
// Server actions: the session user -> the checked, validated, audited write in mutations.ts.

import { revalidatePath } from "next/cache";

import { getSessionUser, type SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse, type ErrorBody } from "@/lib/validation";

import { callContact, smsContact, syncAccountToEspf, testAdapter } from "./mutations";
import { listIntegrationLog } from "./queries";
import { generateWebhookSecret } from "./webhook-secrets/mutations";

export type ActionResult<T> = { ok: true; data: T } | ({ ok: false } & ErrorBody);

async function run<T>(
  work: (user: SessionUser) => Promise<T>,
  revalidate?: string,
): Promise<ActionResult<T>> {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    const data = await work(user);
    if (revalidate) revalidatePath(revalidate);
    return { ok: true, data };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}

/** E9-04: the Integrations tab polls this for the newest log rows. */
export async function integrationLogAction() {
  return run((user) => listIntegrationLog(user));
}

export async function testAdapterAction(adapter: string) {
  return run((user) => testAdapter(user, { adapter }));
}

export async function callContactAction(contactId: string) {
  return run((user) => callContact(user, contactId), "/accounts");
}

export async function smsContactAction(contactId: string, input: { message: string }) {
  return run((user) => smsContact(user, contactId, input), "/accounts");
}

export async function syncAccountToEspfAction(accountId: string) {
  return run((user) => syncAccountToEspf(user, accountId), "/accounts");
}

/** E12-19: make or rotate the organisation's own webhook secret. The answer is its only showing. */
export async function generateWebhookSecretAction(input: { kind: string; keepPrevious: boolean }) {
  return run((user) => generateWebhookSecret(user, input), "/settings");
}
