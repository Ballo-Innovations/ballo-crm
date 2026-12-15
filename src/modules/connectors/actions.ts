"use server";

// connectors module (E18-06) - server actions: the session user -> the checked write.

import { revalidatePath } from "next/cache";

import { getSessionUser, type SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse, type ErrorBody } from "@/lib/validation";

import {
  removeConnector,
  saveAccountingConnector,
  saveChatConnector,
  testConnector,
} from "./mutations";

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

export async function saveChatConnectorAction(input: unknown) {
  return run(async (user) => {
    await saveChatConnector(user, input);
    return { saved: true as const };
  });
}

export async function saveAccountingConnectorAction(input: unknown) {
  return run(async (user) => {
    await saveAccountingConnector(user, input);
    return { saved: true as const };
  });
}

export async function removeConnectorAction(kind: string) {
  return run((user) => removeConnector(user, { kind }));
}

export async function testConnectorAction(kind: string) {
  return run((user) => testConnector(user, { kind }));
}
