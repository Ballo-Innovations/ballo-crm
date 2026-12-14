"use server";

// portal module - server actions (E21-17). The first three are for signed-in staff; the last is
// the customer's own, where the token in the address is the key.

import { getSessionUser, type SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse } from "@/lib/validation";

import { createPortalLink, revokePortalLink, updatePortalDetails } from "./mutations";
import { listPortalLinks } from "./queries";

async function run<T>(work: (user: SessionUser) => Promise<T>) {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    return { ok: true as const, data: await work(user) };
  } catch (err) {
    return { ok: false as const, ...errorResponse(err).body };
  }
}

export async function listPortalLinksAction(accountId: string) {
  return run(async (user) => {
    const view = await listPortalLinks(user, accountId);
    if (!view) throw new AppError("NOT_FOUND", "That record isn't available.");
    return view;
  });
}

export async function createPortalLinkAction(input: unknown) {
  return run((user) => createPortalLink(user, input));
}

export async function revokePortalLinkAction(id: string) {
  return run((user) => revokePortalLink(user, id));
}

/** The customer corrects their own details. No session: the link is the key. */
export async function updatePortalDetailsAction(token: string, input: unknown) {
  try {
    return { ok: true as const, data: await updatePortalDetails(String(token), input) };
  } catch (err) {
    return { ok: false as const, ...errorResponse(err).body };
  }
}
