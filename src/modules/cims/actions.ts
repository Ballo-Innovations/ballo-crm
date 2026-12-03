"use server";

// cims module - RBAC admin, audit log, API keys, data protection.
// Owner: Dev A | Epic: E8 (docs/04-delivery/03-tickets.csv)
//
// Server actions: the session user -> the checked, validated, audited write in mutations.ts.

import { revalidatePath } from "next/cache";

import { getSessionUser, type SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse, type ErrorBody } from "@/lib/validation";

import {
  changeUser,
  createApiKey,
  createProduct,
  createUser,
  eraseAccount,
  erasePerson,
  exportAccount,
  exportPerson,
  revokeApiKey,
  setMarketingConsent,
  updateProduct,
} from "./mutations";

export type ActionResult<T> = { ok: true; data: T } | ({ ok: false } & ErrorBody);

async function run<T>(work: (user: SessionUser) => Promise<T>): Promise<ActionResult<T>> {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    const data = await work(user);
    revalidatePath("/settings");
    revalidatePath("/accounts");
    return { ok: true, data };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}

export async function createUserAction(input: Record<string, string>) {
  return run(async (user) => (await createUser(user, input)).id);
}

export async function changeUserAction(id: string, input: { role?: string; active?: string }) {
  return run(async (user) => (await changeUser(user, id, input)).id);
}

/** Returns the full key once, for the page to show; it is never readable again. */
export async function createApiKeyAction(input: { name: string; userId?: string }) {
  return run(async (user) => {
    const { key, apiKey } = await createApiKey(user, input);
    return { id: apiKey.id, key };
  });
}

export async function revokeApiKeyAction(id: string) {
  return run((user) => revokeApiKey(user, id));
}

export async function setMarketingConsentAction(accountId: string, consent: boolean) {
  return run(
    async (user) =>
      (await setMarketingConsent(user, accountId, { consent: String(consent) })).consentMarketing,
  );
}

/** The export bundle as JSON text, for the page to download. */
export async function exportAccountAction(accountId: string) {
  return run(async (user) => JSON.stringify(await exportAccount(user, accountId), null, 2));
}

export async function eraseAccountAction(accountId: string) {
  return run((user) => eraseAccount(user, accountId));
}

export async function createProductAction(input: Record<string, string>) {
  return run((user) => createProduct(user, input));
}

export async function updateProductAction(code: string, input: Record<string, string>) {
  return run((user) => updateProduct(user, code, input));
}

/** E13-46: one person's lead data, as JSON text for the page to download. */
export async function exportPersonAction(input: { email?: string; phone?: string }) {
  return run(async (user) => JSON.stringify(await exportPerson(user, input), null, 2));
}

export async function erasePersonAction(input: { email?: string; phone?: string }) {
  return run((user) => erasePerson(user, input));
}
