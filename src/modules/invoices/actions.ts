"use server";

// invoices module - server actions (E21-16).

import { revalidatePath } from "next/cache";

import { getSessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse } from "@/lib/validation";

import { createInvoice, deleteInvoice, sendInvoice, updateInvoice, voidInvoice } from "./mutations";

async function run<T>(
  work: (user: NonNullable<Awaited<ReturnType<typeof getSessionUser>>>) => Promise<T>,
) {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    const data = await work(user);
    revalidatePath("/invoices");
    return { ok: true as const, data };
  } catch (err) {
    return { ok: false as const, ...errorResponse(err).body };
  }
}

export async function createInvoiceAction(input: unknown) {
  return run(async (user) => (await createInvoice(user, input)).id);
}

export async function updateInvoiceAction(id: string, input: unknown) {
  return run(async (user) => (await updateInvoice(user, id, input)).id);
}

export async function sendInvoiceAction(id: string) {
  return run(async (user) => (await sendInvoice(user, id)).status);
}

export async function voidInvoiceAction(id: string) {
  return run(async (user) => (await voidInvoice(user, id)).status);
}

export async function deleteInvoiceAction(id: string) {
  return run((user) => deleteInvoice(user, id));
}
