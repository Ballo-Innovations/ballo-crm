"use server";

// mailsync module - server actions (E17-05).

import { revalidatePath } from "next/cache";

import { getSessionUser, type SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse, type ErrorBody } from "@/lib/validation";

import {
  disconnectMailbox,
  markSyncedPrivate,
  saveMailboxOptions,
  saveSyncFullBody,
  syncMine,
} from "./mutations";
import { getMailboxView } from "./queries";

export type ActionResult<T> = { ok: true; data: T } | ({ ok: false } & ErrorBody);

async function run<T>(fn: (user: SessionUser) => Promise<T>): Promise<ActionResult<T>> {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    return { ok: true, data: await fn(user) };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}

const touched = () => {
  revalidatePath("/engagement");
  revalidatePath("/accounts");
  revalidatePath("/leads");
};

export async function mailboxViewAction() {
  return run((user) => getMailboxView(user));
}

export async function syncMailboxAction(connectionId: string) {
  return run(async (user) => {
    const out = await syncMine(user, { itemId: connectionId });
    touched();
    return out;
  });
}

export async function saveMailboxOptionsAction(raw: unknown) {
  return run((user) => saveMailboxOptions(user, raw));
}

export async function markSyncedPrivateAction(itemId: string) {
  return run(async (user) => {
    await markSyncedPrivate(user, { itemId });
    touched();
    return true;
  });
}

export async function disconnectMailboxAction(raw: unknown) {
  return run(async (user) => {
    const out = await disconnectMailbox(user, raw);
    touched();
    return out;
  });
}

export async function saveSyncFullBodyAction(fullBody: boolean) {
  return run((user) => saveSyncFullBody(user, { fullBody }));
}
