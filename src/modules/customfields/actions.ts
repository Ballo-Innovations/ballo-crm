"use server";

// customfields module - server actions (E18-03): the session user -> mutations.ts.

import { revalidatePath } from "next/cache";

import { getSessionUser, type SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse, type ErrorBody } from "@/lib/validation";

import {
  createCustomField,
  deleteCustomField,
  moveCustomField,
  updateCustomField,
} from "./mutations";

export type ActionResult<T> = { ok: true; data: T } | ({ ok: false } & ErrorBody);

async function run<T>(work: (user: SessionUser) => Promise<T>): Promise<ActionResult<T>> {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    const data = await work(user);
    // The fields are loaded in the app layout, for every form and list.
    revalidatePath("/", "layout");
    return { ok: true, data };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}

export async function createCustomFieldAction(input: unknown) {
  return run(async (u) => (await createCustomField(u, input)).id);
}

export async function updateCustomFieldAction(id: string, input: unknown) {
  return run(async (u) => {
    await updateCustomField(u, id, input);
    return null;
  });
}

export async function moveCustomFieldAction(id: string, dir: "up" | "down") {
  return run(async (u) => {
    await moveCustomField(u, id, dir === "up" ? "up" : "down");
    return null;
  });
}

export async function deleteCustomFieldAction(id: string) {
  return run((u) => deleteCustomField(u, id));
}
