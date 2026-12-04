// webhooks module - the queue (E18-05). A record event writes one WebhookDelivery row per
// subscribed endpoint and returns; the sending happens after, in the background, so the user's
// action never waits on a receiver. Failed sends retry with backoff (service.ts) from the same
// row; the scheduler's tick picks up anything a restart left behind.

import "server-only";

import { randomUUID } from "node:crypto";
import { lookup } from "node:dns/promises";

import type { Prisma } from "@prisma/client";

import { tenantDb, type TenantClient } from "@/lib/tenant-db";
import { createNotifications } from "@/modules/notifications/mutations";

import { openSecret } from "./secret";
import {
  DELIVERY_TIMEOUT_MS,
  SIGNATURE_HEADER,
  anyPrivate,
  buildPayload,
  checkEndpointUrl,
  clipError,
  delivered,
  nextAttemptAt,
  signatureHeader,
} from "./service";
import { TEST_EVENT, type RecordRef } from "./types";

export type SendDeps = {
  fetch?: typeof fetch;
  /** Returns why the address may not be called, or null. Tests use a local receiver. */
  checkAddress?: (url: URL) => Promise<string | null>;
  now?: () => Date;
};

/** Refuses a host that is, or resolves to, a private or local address (checked at send time). */
async function defaultCheckAddress(url: URL): Promise<string | null> {
  const check = checkEndpointUrl(url.toString());
  if (!check.ok) return "The address is not a public https:// address";
  const host = url.hostname.replace(/^\[|\]$/g, "");
  try {
    const found = (await lookup(host, { all: true })).map((a) => a.address);
    return anyPrivate(found) ? "The address resolves to a private network" : null;
  } catch {
    return "The address could not be found";
  }
}

// ---------- the record as the API describes it ----------

const LEAD_FIELDS = {
  id: true,
  company: true,
  contactName: true,
  email: true,
  phone: true,
  sector: true,
  source: true,
  channel: true,
  status: true,
  grade: true,
  fitScore: true,
  ownerId: true,
  accountId: true,
  convertedAccountId: true,
  convertedOpportunityId: true,
  customFields: true,
  createdAt: true,
  updatedAt: true,
} as const;
const DEAL_FIELDS = {
  id: true,
  name: true,
  accountId: true,
  stage: true,
  amount: true,
  productCodes: true,
  closeDate: true,
  ownerId: true,
  score: true,
  grade: true,
  weightedValue: true,
  wonAt: true,
  lostReason: true,
  customFields: true,
  createdAt: true,
  updatedAt: true,
} as const;
const QUOTE_FIELDS = {
  id: true,
  number: true,
  version: true,
  opportunityId: true,
  status: true,
  validUntil: true,
  listTotal: true,
  discountTotal: true,
  setupTotal: true,
  total: true,
  decidedAt: true,
  decidedByName: true,
  createdAt: true,
} as const;
const CONTRACT_FIELDS = {
  id: true,
  title: true,
  accountId: true,
  opportunityId: true,
  status: true,
  annualValue: true,
  startDate: true,
  endDate: true,
  createdAt: true,
  updatedAt: true,
} as const;
const MESSAGE_FIELDS = {
  id: true,
  type: true,
  title: true,
  body: true,
  accountId: true,
  contactId: true,
  opportunityId: true,
  occurredAt: true,
} as const;

/** The record an event is about, or null when it is gone. Amounts are ngwee (integers). */
export async function loadRecord(
  db: TenantClient,
  ref: RecordRef,
): Promise<Record<string, unknown> | null> {
  const where = { where: { id: ref.id } };
  switch (ref.kind) {
    case "lead":
      return db.lead.findFirst({ ...where, select: LEAD_FIELDS });
    case "deal":
      return db.opportunity.findFirst({ ...where, select: DEAL_FIELDS });
    case "quote":
      return db.quote.findFirst({ ...where, select: QUOTE_FIELDS });
    case "contract":
      return db.contract.findFirst({ ...where, select: CONTRACT_FIELDS });
    case "message":
      return db.engagementEvent.findFirst({ ...where, select: MESSAGE_FIELDS });
  }
}

// ---------- emit ----------

/**
 * Queues `type` for every active endpoint of the organisation that subscribes to it, and starts
 * sending in the background. Never throws and never waits on a receiver: an event is a side
 * effect of a change that has already happened. Returns how many deliveries were queued.
 */
export async function emitWebhookEvent(
  organisationId: string,
  type: string,
  ref: RecordRef,
  extra: Record<string, unknown> = {},
): Promise<number> {
  try {
    const db = tenantDb(organisationId);
    const endpoints = await db.webhookEndpoint.findMany({
      where: { active: true, events: { has: type } },
      select: { id: true },
    });
    if (endpoints.length === 0) return 0;
    const record = await loadRecord(db, ref);
    if (!record) return 0;
    const eventId = `evt_${randomUUID()}`;
    const payload = buildPayload(eventId, type, new Date(), { [ref.kind]: record, ...extra });
    const { count } = await db.webhookDelivery.createMany({
      data: endpoints.map((e) => ({
        endpointId: e.id,
        event: type,
        eventId,
        payload: payload as unknown as Prisma.InputJsonValue,
      })),
    });
    kick(organisationId);
    return count;
  } catch (err) {
    process.stderr.write(`[webhooks] ${type} not queued for ${organisationId}: ${String(err)}\n`);
    return 0;
  }
}

/** Queues the test event for one endpoint. */
export async function queueTestEvent(
  db: TenantClient,
  endpointId: string,
  now: Date,
): Promise<string> {
  const eventId = `evt_${randomUUID()}`;
  const payload = buildPayload(eventId, TEST_EVENT, now, {
    message: "A test event from BalloCRM. If you can read this, the endpoint works.",
  });
  const row = await db.webhookDelivery.create({
    data: {
      endpointId,
      event: TEST_EVENT,
      eventId,
      payload: payload as unknown as Prisma.InputJsonValue,
    },
    select: { id: true },
  });
  return row.id;
}

// ---------- send ----------

const g = globalThis as unknown as { balloWebhookTimers?: Map<string, NodeJS.Timeout> };
const timers = (g.balloWebhookTimers ??= new Map());

/**
 * Sends the organisation's due deliveries soon, outside the request. Tests call
 * `deliverDueWebhooks` themselves, so nothing is sent behind their back.
 */
export function kick(organisationId: string, delayMs = 0): void {
  if (process.env.NODE_ENV === "test" || timers.has(organisationId)) return;
  const t = setTimeout(() => {
    timers.delete(organisationId);
    void deliverDueWebhooks(organisationId).catch(() => null);
  }, delayMs);
  t.unref?.();
  timers.set(organisationId, t);
}

type Due = {
  id: string;
  attempts: number;
  event: string;
  eventId: string;
  payload: Prisma.JsonValue;
  endpoint: {
    id: string;
    url: string;
    secretEnc: string;
    active: boolean;
    failingSince: Date | null;
  };
};

/**
 * Sends every delivery that is due, one at a time, and records the answer. Never throws.
 * A delivery is claimed before it is sent (its next attempt moved past the timeout), so two
 * runs at once do not send it twice. Returns how many were tried.
 */
export async function deliverDueWebhooks(
  organisationId: string,
  deps: SendDeps = {},
): Promise<number> {
  const now = deps.now ?? (() => new Date());
  const db = tenantDb(organisationId);
  let tried = 0;
  try {
    const due = await db.webhookDelivery.findMany({
      where: { status: "PENDING", nextAttemptAt: { lte: now() } },
      orderBy: { createdAt: "asc" },
      take: 50,
      select: {
        id: true,
        attempts: true,
        event: true,
        eventId: true,
        payload: true,
        endpoint: {
          select: { id: true, url: true, secretEnc: true, active: true, failingSince: true },
        },
      },
    });
    for (const d of due) {
      const lease = new Date(now().getTime() + 2 * DELIVERY_TIMEOUT_MS);
      const claimed = await db.webhookDelivery.updateMany({
        where: { id: d.id, status: "PENDING", nextAttemptAt: { lte: now() } },
        data: { nextAttemptAt: lease },
      });
      if (claimed.count === 0) continue;
      tried += 1;
      await sendOne(organisationId, db, d, deps, now);
    }
    // Retries due within the scheduler's tick are sent on time by a timer of their own.
    const next = await db.webhookDelivery.findFirst({
      where: { status: "PENDING" },
      orderBy: { nextAttemptAt: "asc" },
      select: { nextAttemptAt: true },
    });
    const wait = next?.nextAttemptAt ? next.nextAttemptAt.getTime() - now().getTime() : null;
    if (wait !== null && wait < 10 * 60_000) kick(organisationId, Math.max(wait, 1_000));
  } catch (err) {
    process.stderr.write(`[webhooks] delivery run failed for ${organisationId}: ${String(err)}\n`);
  }
  return tried;
}

async function sendOne(
  organisationId: string,
  db: TenantClient,
  d: Due,
  deps: SendDeps,
  now: () => Date,
): Promise<void> {
  const attempts = d.attempts + 1;
  let code: number | null = null;
  let error: string | null = null;
  if (!d.endpoint.active) {
    error = "The endpoint is switched off";
  } else {
    try {
      const url = new URL(d.endpoint.url);
      const refused = await (deps.checkAddress ?? defaultCheckAddress)(url);
      if (refused) {
        error = refused;
      } else {
        const body = JSON.stringify(d.payload);
        const res = await (deps.fetch ?? fetch)(url, {
          method: "POST",
          redirect: "manual",
          signal: AbortSignal.timeout(DELIVERY_TIMEOUT_MS),
          headers: {
            "content-type": "application/json",
            "user-agent": "BalloCRM-Webhooks/1",
            "x-ballocrm-event": d.event,
            "x-ballocrm-delivery": d.eventId,
            [SIGNATURE_HEADER.toLowerCase()]: signatureHeader(
              body,
              openSecret(d.endpoint.secretEnc),
            ),
          },
          body,
        });
        code = res.status;
        if (!delivered(res.status)) error = `The receiver answered ${res.status}`;
        await res.body?.cancel().catch(() => null);
      }
    } catch (err) {
      const name = err instanceof Error ? err.name : "";
      error =
        name === "TimeoutError" || name === "AbortError"
          ? `No answer within ${DELIVERY_TIMEOUT_MS / 1000} seconds`
          : clipError(err instanceof Error ? err.message : String(err));
    }
  }

  const at = now();
  if (!error) {
    await db.webhookDelivery.update({
      where: { id: d.id },
      data: {
        status: "SUCCEEDED",
        attempts,
        responseCode: code,
        lastError: null,
        deliveredAt: at,
        nextAttemptAt: null,
      },
    });
    if (d.endpoint.failingSince) {
      await db.webhookEndpoint.update({
        where: { id: d.endpoint.id },
        data: { failingSince: null },
      });
    }
    return;
  }
  const retryAt = d.endpoint.active ? nextAttemptAt(attempts, at) : null;
  await db.webhookDelivery.update({
    where: { id: d.id },
    data: {
      status: retryAt ? "PENDING" : "FAILED",
      attempts,
      responseCode: code,
      lastError: error,
      nextAttemptAt: retryAt,
    },
  });
  if (!retryAt && d.endpoint.active && !d.endpoint.failingSince) {
    await markFailing(organisationId, db, d.endpoint, at);
  }
}

/** Every retry failed: the endpoint is marked failing and its admins are told, once. */
async function markFailing(
  organisationId: string,
  db: TenantClient,
  endpoint: { id: string; url: string },
  at: Date,
): Promise<void> {
  const updated = await db.webhookEndpoint.updateMany({
    where: { id: endpoint.id, failingSince: null },
    data: { failingSince: at },
  });
  if (updated.count === 0) return;
  const admins = await db.membership.findMany({
    where: { role: "ADMIN", active: true },
    select: { userId: true },
  });
  await createNotifications(
    organisationId,
    admins.map((a) => ({
      userId: a.userId,
      kind: "INSIGHT" as const,
      title: "A webhook endpoint is failing",
      body: `Events to ${endpoint.url} failed after every retry. Check the receiver, then resend from the delivery log.`,
      href: "/settings?tab=webhooks",
    })),
    null,
  );
}
