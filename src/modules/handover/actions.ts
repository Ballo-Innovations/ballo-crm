"use server";

// handover module - won-deal handover (E19-04). Server actions: the session user -> the
// checked, audited write in mutations.ts.

import { revalidatePath } from "next/cache";

import { getSessionUser, type SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse, type ErrorBody } from "@/lib/validation";

import {
  saveHandoverTemplate,
  sendHandoverWelcome,
  setDeliveryOwner,
  setStepDone,
  updateStep,
} from "./mutations";
import { getAccountHandovers } from "./queries";
import { parseStepLines } from "./service";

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

export async function getAccountHandoversAction(accountId: string) {
  return run(async (user) => {
    const view = await getAccountHandovers(user, accountId);
    if (!view) throw new AppError("NOT_FOUND", "That account isn't available.");
    return view;
  });
}

export async function setStepDoneAction(itemId: string, done: boolean) {
  return run(async (user) => {
    const out = await setStepDone(user, itemId, done);
    revalidatePath("/tasks");
    return out;
  });
}

export async function updateStepAction(
  itemId: string,
  input: { ownerId?: string; dueAt?: string },
) {
  return run((user) => updateStep(user, itemId, input));
}

export async function setDeliveryOwnerAction(handoverId: string, ownerId: string) {
  return run((user) => setDeliveryOwner(user, handoverId, ownerId));
}

export async function sendHandoverWelcomeAction(
  handoverId: string,
  contactId: string,
  message: string,
) {
  return run(async (user) => {
    await sendHandoverWelcome(user, handoverId, contactId, message);
    return { sent: true };
  });
}

export async function saveHandoverTemplateAction(productCode: string, lines: string) {
  return run(async (user) => {
    await saveHandoverTemplate(user, { productCode, steps: parseStepLines(lines) });
    revalidatePath("/settings");
    return { saved: true };
  });
}
