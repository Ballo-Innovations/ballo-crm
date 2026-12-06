"use server";

// nextaction module - server actions (E21-06).

import { getSessionUser, type SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse, parseInput, type ErrorBody } from "@/lib/validation";
import { z } from "zod";

import { acceptNextAction, dismissNextAction } from "./mutations";
import { getNextAction, type NextActionView } from "./queries";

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

const subjectSchema = z.object({
  type: z.enum(["lead", "opportunity", "account"]),
  id: z.string().min(1).max(40),
});

export async function getNextActionAction(
  raw: unknown,
): Promise<ActionResult<NextActionView | null>> {
  return run(async (user) => {
    const { type, id } = parseInput(subjectSchema, raw);
    return getNextAction(user, type, id);
  });
}

export async function acceptNextActionAction(raw: unknown) {
  return run(async (user) => {
    await acceptNextAction(user, raw);
    return null;
  });
}

export async function dismissNextActionAction(raw: unknown) {
  return run(async (user) => {
    await dismissNextAction(user, raw);
    return null;
  });
}
