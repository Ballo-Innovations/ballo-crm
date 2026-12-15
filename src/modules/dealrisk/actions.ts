"use server";

// dealrisk module - server actions (E16-06). Thin: session, then the module's functions, which
// check the role, parse the input and audit.

import { revalidatePath } from "next/cache";

import { getSessionUser, type SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse, type ErrorBody } from "@/lib/validation";

import { dismissRiskFlag } from "./mutations";
import { dealRiskFlags } from "./queries";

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

export async function dealRiskFlagsAction(opportunityId: string) {
  return run((user) => dealRiskFlags(user, opportunityId));
}

export async function dismissRiskFlagAction(raw: unknown) {
  return run(async (user) => {
    const out = await dismissRiskFlag(user, raw);
    revalidatePath("/intelligence");
    return out;
  });
}
