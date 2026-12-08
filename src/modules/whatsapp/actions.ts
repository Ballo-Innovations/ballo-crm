"use server";

// Settings, WhatsApp: the session user -> the checked, validated, audited work in store.ts.

import { revalidatePath } from "next/cache";

import { getSessionUser, type SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse, type ErrorBody } from "@/lib/validation";

import { saveBotSettings } from "./bot-store";
import { completeWhatsAppSignup, disconnectWhatsAppNumber, getWhatsAppView } from "./store";

type ActionResult<T> = { ok: true; data: T } | ({ ok: false } & ErrorBody);

async function run<T>(work: (user: SessionUser) => Promise<T>): Promise<ActionResult<T>> {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    const data = await work(user);
    return { ok: true, data };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}

export async function whatsappViewAction() {
  return run((user) => getWhatsAppView(user));
}

export async function completeWhatsAppSignupAction(input: unknown) {
  const res = await run((user) => completeWhatsAppSignup(user, input));
  if (res.ok) revalidatePath("/settings");
  return res;
}

export async function disconnectWhatsAppAction() {
  const res = await run((user) => disconnectWhatsAppNumber(user));
  if (res.ok) revalidatePath("/settings");
  return res;
}

export async function saveWhatsAppBotAction(input: unknown) {
  const res = await run((user) => saveBotSettings(user, input));
  if (res.ok) revalidatePath("/settings");
  return res;
}
