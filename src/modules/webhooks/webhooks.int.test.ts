import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { db as platformDb } from "@/lib/db";
import type { AppError } from "@/lib/errors";
import type { SessionUser } from "@/lib/auth";
import { verifyWebhookSignature } from "@/modules/integrations/service";
import { changeOpportunityStage, createLead } from "@/modules/pipeline/mutations";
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
import { openSecret } from "./secret";

// E18-05: endpoints are added by an admin on Growth or above; events are queued, signed and sent
// to a local receiver; failures retry with backoff and then mark the endpoint failing.
process.env.AUTH_SECRET ??= "test-secret-for-webhooks-at-least-32-chars";
const TAG = `wh${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const PUBLIC = async () => ["93.184.216.34"];
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;

type Got = { headers: IncomingMessage["headers"]; body: string };
let server: Server;
let base: string;
let got: Got[] = [];
let answer = 200;

let org: TestOrg;
let admin: SessionUser;
let rep: SessionUser;

/** Adds an endpoint through the real mutation, then points it at the local receiver. */
async function endpoint(events: string[], path = "/hook") {
  const made = await createWebhookEndpoint(
    admin,
    { url: `https://hooks.kafue.example${path}`, events },
    { resolve: PUBLIC },
  );
  await org.db.webhookEndpoint.update({
    where: { id: made.endpoint.id },
    data: { url: `${base}${path}` },
  });
  return made;
}
const send = (now?: Date) =>
  deliverDueWebhooks(org.id, {
    checkAddress: async () => null,
    ...(now ? { now: () => now } : {}),
  });

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (c: Buffer) => (body += c.toString("utf8")));
    req.on("end", () => {
      got.push({ headers: req.headers, body });
      res.statusCode = answer;
      res.end("ok");
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  org = await createTestOrg(TAG);
  admin = await org.user("admin", "ADMIN");
  rep = await org.user("rep", "REP");
});

afterAll(async () => {
  await org?.remove();
  await new Promise((r) => server?.close(r));
});

beforeEach(async () => {
  got = [];
  answer = 200;
  await org.db.webhookEndpoint.deleteMany({});
});

describe("adding an endpoint", () => {
  it("returns the secret once and keeps it only encrypted, with the last four in clear", async () => {
    const { endpoint: e, secret } = await createWebhookEndpoint(
      admin,
      { url: "https://hooks.kafue.example/crm", events: ["deal.won", "deal.won"] },
      { resolve: PUBLIC },
    );
    expect(secret).toMatch(/^whsec_/);
    const row = await org.db.webhookEndpoint.findUniqueOrThrow({ where: { id: e.id } });
    expect(row.secretEnc).not.toContain(secret);
    expect(openSecret(row.secretEnc)).toBe(secret);
    expect(row.secretLast4).toBe(secret.slice(-4));
    expect(row.events).toEqual(["deal.won"]);
    expect(JSON.stringify(e)).not.toContain(row.secretEnc);
    const audit = await platformDb.auditLog.findFirst({
      where: { entity: "WebhookEndpoint", entityId: e.id, action: "CREATE" },
    });
    expect(JSON.stringify(audit?.after)).not.toContain("secretEnc");
  });

  it("refuses http, private and loopback addresses, and names that resolve to them", async () => {
    for (const url of [
      "http://hooks.kafue.example",
      "https://127.0.0.1/x",
      "https://10.0.0.1/x",
      "https://localhost/x",
    ]) {
      expect(
        (
          await caught(
            createWebhookEndpoint(admin, { url, events: ["deal.won"] }, { resolve: PUBLIC }),
          )
        ).code,
      ).toBe("VALIDATION");
    }
    const err = await caught(
      createWebhookEndpoint(
        admin,
        { url: "https://inside.kafue.example/x", events: ["deal.won"] },
        { resolve: async () => ["192.168.0.4"] },
      ),
    );
    expect(err.fields?.url).toMatch(/private or local network/);
  });

  it("is for admins on a plan with webhooks", async () => {
    expect(
      (
        await caught(
          createWebhookEndpoint(
            rep,
            { url: "https://x.example", events: ["deal.won"] },
            { resolve: PUBLIC },
          ),
        )
      ).code,
    ).toBe("FORBIDDEN");
    await platformDb.organisation.update({ where: { id: org.id }, data: { plan: "STARTER" } });
    try {
      const err = await caught(
        createWebhookEndpoint(
          admin,
          { url: "https://x.example", events: ["deal.won"] },
          { resolve: PUBLIC },
        ),
      );
      expect(err.code).toBe("FORBIDDEN");
      expect(err.message).toMatch(/Growth plan/);
      expect(await listWebhookEndpoints(admin)).toEqual({ allowed: false });
    } finally {
      await platformDb.organisation.update({ where: { id: org.id }, data: { plan: "ENTERPRISE" } });
    }
  });
});

describe("sending", () => {
  it("a new lead is queued without sending, then sent signed to the subscribed endpoint only", async () => {
    const { secret } = await endpoint(["lead.created"]);
    await endpoint(["deal.won"], "/other");
    const lead = await createLead(rep, { company: `${TAG} Chisamba Mills`, contactName: "Mwila" });
    expect(got).toHaveLength(0); // the user's action did not wait on the receiver

    const queued = await org.db.webhookDelivery.findMany({});
    expect(queued).toHaveLength(1);
    expect(queued[0]).toMatchObject({ event: "lead.created", status: "PENDING", attempts: 0 });

    expect(await send()).toBe(1);
    expect(got).toHaveLength(1);
    const { headers, body } = got[0]!;
    expect(verifyWebhookSignature(body, String(headers["x-ballocrm-signature"]), secret)).toBe(
      true,
    );
    expect(headers["x-ballocrm-event"]).toBe("lead.created");
    const payload = JSON.parse(body) as {
      id: string;
      type: string;
      data: { lead: { id: string; company: string } };
    };
    expect(payload).toMatchObject({
      type: "lead.created",
      data: { lead: { id: lead.id, company: `${TAG} Chisamba Mills` } },
    });
    expect(headers["x-ballocrm-delivery"]).toBe(payload.id);
    expect(await org.db.webhookDelivery.findFirstOrThrow({})).toMatchObject({
      status: "SUCCEEDED",
      attempts: 1,
      responseCode: 200,
    });
    expect(await send()).toBe(0); // nothing is sent twice
  });

  it("winning a deal sends stage_changed and won with the stages", async () => {
    await endpoint(["deal.stage_changed", "deal.won", "deal.lost"]);
    const account = await org.db.account.create({
      data: { name: `${TAG} Co`, sector: "RETAIL", ownerId: rep.id },
    });
    const deal = await org.db.opportunity.create({
      data: {
        accountId: account.id,
        name: `${TAG} Racks`,
        amount: 5_000_00,
        stage: "NEGOTIATE",
        closeDate: new Date("2031-06-30"),
        ownerId: rep.id,
      },
    });
    await changeOpportunityStage(rep, deal.id, { stage: "CLOSED_WON" });
    await send();
    const types = got.map((g) => (JSON.parse(g.body) as { type: string }).type).sort();
    expect(types).toEqual(["deal.stage_changed", "deal.won"]);
    const won = JSON.parse(got.find((g) => g.body.includes('"deal.won"'))!.body) as {
      data: {
        deal: { id: string; stage: string; amount: number };
        fromStage: string;
        toStage: string;
      };
    };
    expect(won.data).toMatchObject({
      deal: { id: deal.id, stage: "CLOSED_WON", amount: 5_000_00 },
      fromStage: "NEGOTIATE",
      toStage: "CLOSED_WON",
    });
  });

  it("an endpoint that is off gets nothing queued", async () => {
    const { endpoint: e } = await endpoint(["lead.created"]);
    await updateWebhookEndpoint(admin, e.id, { active: false });
    expect(await emitWebhookEvent(org.id, "lead.created", { kind: "lead", id: "missing" })).toBe(0);
    await createLead(rep, { company: `${TAG} Off`, contactName: "X" });
    expect(await org.db.webhookDelivery.count({})).toBe(0);
  });

  it("a failure retries with backoff, then fails, marks the endpoint failing and tells the admins once", async () => {
    const { endpoint: e } = await endpoint(["lead.created"]);
    answer = 500;
    await createLead(rep, { company: `${TAG} Failing`, contactName: "X" });
    let now = new Date();
    await send(now);
    let d = await org.db.webhookDelivery.findFirstOrThrow({});
    expect(d).toMatchObject({
      status: "PENDING",
      attempts: 1,
      responseCode: 500,
      lastError: "The receiver answered 500",
    });
    expect(Math.round((d.nextAttemptAt!.getTime() - now.getTime()) / 60_000)).toBe(1);
    expect(await send(now)).toBe(0); // not due yet

    for (const wait of [1, 5, 30, 120, 720]) {
      now = new Date(now.getTime() + wait * 60_000 + 1000);
      await send(now);
    }
    d = await org.db.webhookDelivery.findFirstOrThrow({});
    expect(d).toMatchObject({ status: "FAILED", attempts: 6, nextAttemptAt: null });
    expect(got).toHaveLength(6);
    const ep = await org.db.webhookEndpoint.findUniqueOrThrow({ where: { id: e.id } });
    expect(ep.failingSince).not.toBeNull();
    expect(
      await org.db.notification.count({
        where: { userId: admin.id, title: "A webhook endpoint is failing" },
      }),
    ).toBe(1);

    // Resend makes a new row with the same event id; a success clears failing.
    answer = 204;
    const { deliveryId } = await resendWebhookDelivery(admin, d.id);
    await send();
    const again = await org.db.webhookDelivery.findUniqueOrThrow({ where: { id: deliveryId } });
    expect(again).toMatchObject({ status: "SUCCEEDED", eventId: d.eventId, responseCode: 204 });
    expect(
      (await org.db.webhookEndpoint.findUniqueOrThrow({ where: { id: e.id } })).failingSince,
    ).toBeNull();
  });

  it("an address refused at send time is a logged failure and nothing is sent", async () => {
    const { endpoint: e } = await endpoint(["lead.created"]);
    await sendTestWebhook(admin, e.id);
    await deliverDueWebhooks(org.id, {
      checkAddress: async () => "The address resolves to a private network",
    });
    expect(await org.db.webhookDelivery.findFirstOrThrow({})).toMatchObject({
      event: "webhook.test",
      status: "PENDING",
      attempts: 1,
      lastError: "The address resolves to a private network",
    });
    expect(got).toHaveLength(0);
  });

  it("the test event reaches the endpoint whatever it subscribes to, and delete removes the log", async () => {
    const { endpoint: e } = await endpoint(["contract.signed"]);
    await sendTestWebhook(admin, e.id);
    await send();
    expect(JSON.parse(got[0]!.body)).toMatchObject({ type: "webhook.test" });
    const view = await listWebhookEndpoints(admin);
    expect(view.allowed && view.endpoints[0]!.deliveries[0]).toMatchObject({
      event: "webhook.test",
      status: "SUCCEEDED",
    });
    await deleteWebhookEndpoint(admin, e.id);
    expect(await org.db.webhookDelivery.count({})).toBe(0);
  });
});
