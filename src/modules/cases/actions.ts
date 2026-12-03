"use server";

// cases module - support cases (E19-05). Server actions: the session user -> the checked,
// audited write in mutations.ts.

import { getSessionUser, type SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse, type ErrorBody } from "@/lib/validation";

import { createCase, moveCase, updateCase } from "./mutations";
import { listCases } from "./queries";

export type ActionResult<T> = { ok: true; data: T } | ({ ok: false } & ErrorBody);

async function run<T>(work: (user: SessionUser) => Promise<T>): Promise<ActionResult<T>> {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    return { ok: true, data: await work(user) };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}

export async function listCasesAction(accountId: string) {
  return run(async (user) => {
    const view = await listCases(user, accountId);
    if (!view) throw new AppError("NOT_FOUND", "That account isn't available.");
    return view;
  });
}

export async function createCaseAction(accountId: string, input: Record<string, string>) {
  return run(async (user) => ({ id: (await createCase(user, accountId, input)).id }));
}

export async function updateCaseAction(id: string, input: Record<string, string>) {
  return run(async (user) => ({ id: (await updateCase(user, id, input)).id }));
}

export async function moveCaseAction(id: string, status: string) {
  return run(async (user) => ({ id: (await moveCase(user, id, { status })).id }));
}
