import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { AppError } from "@/lib/errors";
import type { SessionUser } from "@/lib/auth";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { deliverDueWebhooks, emitWebhookEvent } from "./deliver";
import {
  createWebhookEndpoint,
  deleteWebhookEndpoint,
  resendWebhookDelivery,
  sendTestWebhook,
  updateWebhookEndpoint,
} from "./mutations";
import { listWebhookEndpoints } from "./queries";

// E18-05, ADR-005: another organisation cannot see, change, test or resend this one's webhooks,
// and its events never reach this one's endpoints.
process.env.AUTH_SECRET ??= "test-secret-for-webhooks-at-least-32-chars";
const TAG = `whi${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const PUBLIC = async () => ["93.184.216.34"];
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;
let a: TestOrg;
let b: TestOrg;
let adminA: SessionUser;
let adminB: SessionUser;
let endpointId: string;
let deliveryId: string;

beforeAll(async () => {
  a = await createTestOrg(`${TAG}-a`);
  b = await createTestOrg(`${TAG}-b`);
  adminA = await a.user("admin", "ADMIN");
  adminB = await b.user("admin", "ADMIN");
  endpointId = (
    await createWebhookEndpoint(
      adminA,
      { url: "https://hooks.kafue.example/a", events: ["lead.created"] },
      { resolve: PUBLIC },
    )
  ).endpoint.id;
  deliveryId = (await sendTestWebhook(adminA, endpointId)).deliveryId;
});

afterAll(async () => {
  await b?.remove();
  await a?.remove();
});

describe("webhooks across organisations", () => {
  it("B's list is empty and B cannot change, test, delete or resend A's", async () => {
    expect(await listWebhookEndpoints(adminB)).toEqual({ allowed: true, endpoints: [] });
    expect((await caught(updateWebhookEndpoint(adminB, endpointId, { active: false }))).code).toBe(
      "NOT_FOUND",
    );
    expect((await caught(sendTestWebhook(adminB, endpointId))).code).toBe("NOT_FOUND");
    expect((await caught(deleteWebhookEndpoint(adminB, endpointId))).code).toBe("NOT_FOUND");
    expect((await caught(resendWebhookDelivery(adminB, deliveryId))).code).toBe("NOT_FOUND");
    expect(
      await a.db.webhookEndpoint.findUniqueOrThrow({ where: { id: endpointId } }),
    ).toMatchObject({ active: true });
  });

  it("B's events and B's delivery run never touch A's endpoint", async () => {
    const lead = await b.db.lead.create({ data: { company: `${TAG} B lead`, contactName: "X" } });
    expect(await emitWebhookEvent(b.id, "lead.created", { kind: "lead", id: lead.id })).toBe(0);
    // A's lead id cannot be sent through B either.
    const aLead = await a.db.lead.create({ data: { company: `${TAG} A lead`, contactName: "Y" } });
    expect(await emitWebhookEvent(b.id, "lead.created", { kind: "lead", id: aLead.id })).toBe(0);
    expect(await deliverDueWebhooks(b.id, { checkAddress: async () => null })).toBe(0);
    expect(await a.db.webhookDelivery.count({ where: { endpointId } })).toBe(1);
    expect(await b.db.webhookDelivery.count({})).toBe(0);
  });
});
