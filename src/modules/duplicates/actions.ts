"use server";

// duplicates module - server actions (E18-04).

import { revalidatePath } from "next/cache";

import { getSessionUser, type SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse, type ErrorBody } from "@/lib/validation";

import { fillBlanks, mergeRecords } from "./mutations";
import { findDuplicateMatches, type DuplicateMatch } from "./queries";
import type { MergeResult } from "./types";

export type ActionResult<T> = { ok: true; data: T } | ({ ok: false } & ErrorBody);

async function run<T>(
  work: (u: SessionUser) => Promise<T>,
  paths: string[],
): Promise<ActionResult<T>> {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    const data = await work(user);
    for (const p of paths) revalidatePath(p);
    return { ok: true, data };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}

export async function mergeRecordsAction(input: unknown): Promise<ActionResult<MergeResult>> {
  return run((u) => mergeRecords(u, input), ["/settings", "/leads", "/accounts", "/pipeline"]);
}

/** Before a lead or contact is saved: the records it may duplicate. Reads only. */
export async function checkDuplicatesAction(
  entity: "LEAD" | "CONTACT",
  input: Record<string, string>,
): Promise<ActionResult<DuplicateMatch[]>> {
  return run((u) => findDuplicateMatches(u, entity, input), []);
}

export async function fillBlanksAction(
  entity: "LEAD" | "CONTACT",
  existingId: string,
  input: Record<string, string>,
): Promise<ActionResult<{ id: string; filled: string[] }>> {
  return run((u) => fillBlanks(u, entity, existingId, input), ["/leads", "/accounts"]);
}
