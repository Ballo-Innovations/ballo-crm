"use server";

// knowledge module - Product knowledge base (E15-02).
//
// Server actions: the session user -> the checked, validated, audited write in mutations.ts.

import { revalidatePath } from "next/cache";

import { getSessionUser, type SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse, type ErrorBody } from "@/lib/validation";

import { saveKnowledge } from "./mutations";
import { getSheet } from "./queries";
import type { KnowledgeInput } from "./types";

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

export async function saveKnowledgeAction(code: string, input: KnowledgeInput) {
  return run(async (user) => {
    const saved = await saveKnowledge(user, code, input);
    revalidatePath("/products");
    return saved;
  });
}

/** A sheet for a drawer elsewhere (a deal, a recommendation). */
export async function getSheetAction(code: string) {
  return run((user) => getSheet(user, code));
}
