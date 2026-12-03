// webhooks module - reads (E18-05).

import "server-only";

import type { SessionUser } from "@/lib/auth";
import { db as platformDb } from "@/lib/db";
import { planAllows } from "@/lib/plans";
import { assertCan } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";

import type { WebhooksView } from "./types";

/** How many deliveries each endpoint's log shows, newest first. */
export const LOG_SIZE = 20;

/** The Settings tab: the endpoints with their latest deliveries, or that the plan lacks them. */
export async function listWebhookEndpoints(user: SessionUser): Promise<WebhooksView> {
  assertCan(user, "admin.manage");
  const { plan } = await platformDb.organisation.findUniqueOrThrow({
    where: { id: user.organisationId },
    select: { plan: true },
  });
  if (!planAllows(plan, "api")) return { allowed: false };
  const endpoints = await tenantDb(user.organisationId).webhookEndpoint.findMany({
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      url: true,
      secretLast4: true,
      events: true,
      active: true,
      failingSince: true,
      createdAt: true,
      deliveries: {
        orderBy: { createdAt: "desc" },
        take: LOG_SIZE,
        select: {
          id: true,
          event: true,
          eventId: true,
          status: true,
          attempts: true,
          responseCode: true,
          lastError: true,
          createdAt: true,
          deliveredAt: true,
          nextAttemptAt: true,
        },
      },
    },
  });
  return { allowed: true, endpoints };
}
