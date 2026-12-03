"use server";

// webhooks module - server actions (E18-05): the session user -> mutations.ts.

import { revalidatePath } from "next/cache";

import { getSessionUser, type SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse, type ErrorBody } from "@/lib/validation";

import {
  createWebhookEndpoint,
  deleteWebhookEndpoint,
  resendWebhookDelivery,
  sendTestWebhook,
  updateWebhookEndpoint,
} from "./mutations";
import { listWebhookEndpoints } from "./queries";

export type ActionResult<T> = { ok: true; data: T } | ({ ok: false } & ErrorBody);

async function run<T>(work: (user: SessionUser) => Promise<T>): Promise<ActionResult<T>> {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    const data = await work(user);
    revalidatePath("/settings");
    return { ok: true, data };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}

export async function createWebhookEndpointAction(input: unknown) {
  return run(async (u) => {
    const { endpoint, secret } = await createWebhookEndpoint(u, input);
    return { id: endpoint.id, url: endpoint.url, secret };
  });
}

export async function updateWebhookEndpointAction(id: string, input: unknown) {
  return run(async (u) => {
    await updateWebhookEndpoint(u, id, input);
    return null;
  });
}

export async function deleteWebhookEndpointAction(id: string) {
  return run((u) => deleteWebhookEndpoint(u, id));
}

export async function sendTestWebhookAction(id: string) {
  return run((u) => sendTestWebhook(u, id));
}

export async function resendWebhookDeliveryAction(id: string) {
  return run((u) => resendWebhookDelivery(u, id));
}

/** The log refreshes itself while deliveries are on their way. */
export async function listWebhookEndpointsAction() {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    return { ok: true as const, data: await listWebhookEndpoints(user) };
  } catch (err) {
    return { ok: false as const, ...errorResponse(err).body };
  }
}
