"use server";

// platform module - the platform admin console (E12-14).
//
// Server actions: the signed-in person -> the checked, validated, audited command in
// mutations.ts. The person comes from `getSessionIdentity`, not `getSessionUser`: the console is
// outside any organisation, so it must work even when the admin's own organisation cannot be
// opened. Whether they are a platform admin is read from the database in the mutation.

import { revalidatePath } from "next/cache";

import { getSessionIdentity } from "@/lib/auth";
import { errorResponse, type ErrorBody } from "@/lib/validation";

import { runConsoleCommand, type ConsoleResult } from "./mutations";

export type ConsoleActionResult = { ok: true; data: ConsoleResult } | ({ ok: false } & ErrorBody);

export async function consoleCommandAction(
  organisationId: string,
  command: { action: string; days?: string | number; plan?: string },
): Promise<ConsoleActionResult> {
  try {
    const data = await runConsoleCommand(await getSessionIdentity(), organisationId, command);
    revalidatePath("/platform");
    return { ok: true, data };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}
