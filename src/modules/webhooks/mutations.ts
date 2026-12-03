// webhooks module - writes (E18-05). ADMIN only, from the Growth plan; every change audited.

import "server-only";

import { lookup } from "node:dns/promises";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { db as platformDb } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { planAllows } from "@/lib/plans";
import { assertCan } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";
import { parseInput } from "@/lib/validation";

import { kick, queueTestEvent } from "./deliver";
import { sealSecret } from "./secret";
import {
  URL_REFUSAL_MESSAGE,
  anyPrivate,
  checkEndpointUrl,
  generateWebhookSecret,
} from "./service";
import { endpointChangeSchema, endpointInputSchema } from "./types";

export type CreateDeps = { resolve?: (host: string) => Promise<string[]> };

const resolveHost = async (host: string) =>
  (await lookup(host, { all: true })).map((a) => a.address);

/** The admin of an organisation whose plan includes webhooks, or a clear refusal. */
export async function assertWebhooksAllowed(user: SessionUser): Promise<void> {
  assertCan(user, "admin.manage");
  const { plan } = await platformDb.organisation.findUniqueOrThrow({
    where: { id: user.organisationId },
    select: { plan: true },
  });
  if (!planAllows(plan, "api")) {
    throw new AppError("FORBIDDEN", "Webhooks are part of the Growth plan. Move up to use them.");
  }
}

const SAFE_FIELDS = {
  id: true,
  url: true,
  secretLast4: true,
  events: true,
  active: true,
  failingSince: true,
  createdAt: true,
} as const;

/**
 * Adds an endpoint. The URL must be https and must not be, or resolve to, a private or local
 * address (a name that does not resolve yet is allowed; each send checks again). Returns the
 * signing secret, which is shown this once and kept only encrypted.
 */
export async function createWebhookEndpoint(
  user: SessionUser,
  raw: unknown,
  deps: CreateDeps = {},
) {
  await assertWebhooksAllowed(user);
  const input = parseInput(endpointInputSchema, raw);
  const check = checkEndpointUrl(input.url);
  if (!check.ok) {
    const message = URL_REFUSAL_MESSAGE[check.reason];
    throw new AppError("VALIDATION", message, { url: message });
  }
  const host = check.url.hostname.replace(/^\[|\]$/g, "");
  const addresses = await (deps.resolve ?? resolveHost)(host).catch(() => [] as string[]);
  if (anyPrivate(addresses)) {
    const message = URL_REFUSAL_MESSAGE.PRIVATE_ADDRESS;
    throw new AppError("VALIDATION", message, { url: message });
  }
  const secret = generateWebhookSecret();
  const db = tenantDb(user.organisationId);
  const endpoint = await withAudit(
    {
      actor: user,
      entity: "WebhookEndpoint",
      entityId: (e: { id: string }) => e.id,
      action: "CREATE",
      after: (e: unknown) => e,
    },
    () =>
      db.webhookEndpoint.create({
        data: {
          url: check.url.toString(),
          events: [...new Set(input.events)],
          secretEnc: sealSecret(secret),
          secretLast4: secret.slice(-4),
          createdById: user.id,
        },
        select: SAFE_FIELDS,
      }),
  );
  return { endpoint, secret };
}

async function findEndpoint(user: SessionUser, id: string) {
  const found = await tenantDb(user.organisationId).webhookEndpoint.findFirst({
    where: { id },
    select: SAFE_FIELDS,
  });
  if (!found) throw new AppError("NOT_FOUND", "That webhook endpoint is gone.");
  return found;
}

/** Switches an endpoint on or off, or changes its events. Switching on clears failing. */
export async function updateWebhookEndpoint(user: SessionUser, id: string, raw: unknown) {
  await assertWebhooksAllowed(user);
  const change = parseInput(endpointChangeSchema, raw);
  const before = await findEndpoint(user, id);
  const db = tenantDb(user.organisationId);
  return withAudit(
    {
      actor: user,
      entity: "WebhookEndpoint",
      entityId: id,
      action: "UPDATE",
      before,
      after: (e: unknown) => e,
    },
    () =>
      db.webhookEndpoint.update({
        where: { id },
        data: {
          ...(change.active !== undefined ? { active: change.active } : {}),
          ...(change.active ? { failingSince: null } : {}),
          ...(change.events ? { events: [...new Set(change.events)] } : {}),
        },
        select: SAFE_FIELDS,
      }),
  );
}

/** Removes an endpoint and its delivery log. */
export async function deleteWebhookEndpoint(user: SessionUser, id: string) {
  await assertWebhooksAllowed(user);
  const before = await findEndpoint(user, id);
  const db = tenantDb(user.organisationId);
  await withAudit(
    { actor: user, entity: "WebhookEndpoint", entityId: id, action: "DELETE", before, after: null },
    () => db.webhookEndpoint.delete({ where: { id } }),
  );
  return { id };
}

/** Queues the test event for an endpoint and sends it in the background. */
export async function sendTestWebhook(user: SessionUser, id: string, now = new Date()) {
  await assertWebhooksAllowed(user);
  await findEndpoint(user, id);
  const db = tenantDb(user.organisationId);
  const deliveryId = await withAudit(
    {
      actor: user,
      entity: "WebhookDelivery",
      entityId: (d: string) => d,
      action: "CREATE",
      after: { endpointId: id, event: "webhook.test" },
    },
    () => queueTestEvent(db, id, now),
  );
  kick(user.organisationId);
  return { deliveryId };
}

/**
 * Sends a delivery again, as a new row with the same event id and payload, so the receiver can
 * tell it is a repeat and the log keeps what happened the first time.
 */
export async function resendWebhookDelivery(user: SessionUser, deliveryId: string) {
  await assertWebhooksAllowed(user);
  const db = tenantDb(user.organisationId);
  const found = await db.webhookDelivery.findFirst({
    where: { id: deliveryId },
    select: { endpointId: true, event: true, eventId: true, payload: true },
  });
  if (!found) throw new AppError("NOT_FOUND", "That delivery is gone.");
  const copy = await withAudit(
    {
      actor: user,
      entity: "WebhookDelivery",
      entityId: (d: { id: string }) => d.id,
      action: "CREATE",
      after: { resentFrom: deliveryId, event: found.event, eventId: found.eventId },
    },
    () =>
      db.webhookDelivery.create({
        data: {
          endpointId: found.endpointId,
          event: found.event,
          eventId: found.eventId,
          payload: found.payload ?? {},
        },
        select: { id: true },
      }),
  );
  kick(user.organisationId);
  return { deliveryId: copy.id };
}
