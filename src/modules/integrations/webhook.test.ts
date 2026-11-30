import { describe, expect, it } from "vitest";

import { signWebhookBody } from "./service";
import type { IntegrationLogEntry } from "./types";
import {
  handleBalloAdsWebhook,
  type DeliveryUpdate,
  type ReplyEventInput,
  type WebhookStore,
} from "./webhook";

// E9-08: POST /api/v1/webhooks/balloads decision logic, with in-memory storage.

const SECRET = "whsec_test";
const NOW = new Date("2026-11-30T08:00:00Z");

function fakeStore(
  opts: {
    sender?: { contactId: string; accountId: string } | null;
    seen?: string[];
    fail?: boolean;
  } = {},
) {
  const writes = {
    deliveries: [] as DeliveryUpdate[],
    replies: [] as ReplyEventInput[],
    lookups: 0,
  };
  const store: WebhookStore = {
    async recordDelivery(update) {
      if (opts.fail) throw new Error("db down");
      writes.deliveries.push(update);
      return 2;
    },
    async findReplySender() {
      writes.lookups += 1;
      return opts.sender ?? null;
    },
    async replyAlreadyRecorded(id) {
      return (opts.seen ?? []).includes(id);
    },
    async createReplyEvent(input) {
      writes.replies.push(input);
      return { id: "ev-1" };
    },
  };
  return { store, writes };
}

function run(
  body: unknown,
  signature: string | null | "valid",
  store: WebhookStore,
  secret: string | null = SECRET,
) {
  const rawBody = typeof body === "string" ? body : JSON.stringify(body);
  const logs: IntegrationLogEntry[] = [];
  const log = async (entry: IntegrationLogEntry) => {
    logs.push(entry);
    return { id: "l" };
  };
  const sig = signature === "valid" ? `sha256=${signWebhookBody(rawBody, SECRET)}` : signature;
  return handleBalloAdsWebhook(
    { rawBody, signature: sig },
    { secret: secret ?? undefined, store, log, now: () => NOW },
  ).then((res) => ({ res, logs }));
}

// Exactly what the mock-integrations service posts (E9-02), our assumed BalloAds format.
const RECEIPT_AT = "2026-11-30T07:58:00.000Z";
const delivery = {
  event: "sms.status",
  id: "msg-1",
  status: "SENT",
  recipients: ["0971234567"],
  occurredAt: RECEIPT_AT,
};
const reply = {
  event: "sms.reply",
  id: "evt-9",
  from: "0971234567",
  message: "Yes, call me",
};

describe("signature", () => {
  it.each([
    ["missing", null],
    ["wrong", `sha256=${"0".repeat(64)}`],
    ["garbage", "not-a-signature"],
  ])("a %s signature returns 401 and writes nothing", async (_label, signature) => {
    const f = fakeStore({ sender: { contactId: "c", accountId: "a" } });
    const { res, logs } = await run(reply, signature, f.store);
    expect(res.status).toBe(401);
    expect(logs).toHaveLength(0);
    expect(f.writes).toEqual({ deliveries: [], replies: [], lookups: 0 });
  });

  it("no configured secret rejects even a request signed with some secret", async () => {
    const f = fakeStore();
    const { res, logs } = await run(delivery, "valid", f.store, null);
    expect(res.status).toBe(401);
    expect(logs).toHaveLength(0);
  });

  it("a body changed after signing is rejected", async () => {
    const f = fakeStore();
    const sig = `sha256=${signWebhookBody(JSON.stringify(delivery), SECRET)}`;
    const { res } = await run({ ...delivery, status: "failed" }, sig, f.store);
    expect(res.status).toBe(401);
    expect(f.writes.deliveries).toHaveLength(0);
  });
});

describe("delivery receipts", () => {
  it("update the message status and write an IN log row", async () => {
    const f = fakeStore();
    const { res, logs } = await run(delivery, "valid", f.store);
    expect(res.status).toBe(200);
    expect(f.writes.deliveries).toEqual([
      {
        messageId: "msg-1",
        status: "SENT",
        providerStatus: "SENT",
        error: undefined,
        at: new Date(RECEIPT_AT),
      },
    ]);
    expect(logs).toEqual([
      expect.objectContaining({
        adapter: "SMS",
        direction: "IN",
        status: "OK",
        payload: expect.objectContaining({ source: "balloads-webhook" }),
      }),
    ]);
  });

  it("a failed delivery is logged as FAILED", async () => {
    const f = fakeStore();
    const at = "2026-11-30T07:59:00Z";
    const { res, logs } = await run(
      {
        event: "email.status",
        id: "em-1",
        status: "failed",
        error: "Mailbox full",
        occurredAt: at,
      },
      "valid",
      f.store,
    );
    expect(res.status).toBe(200);
    expect(f.writes.deliveries[0]).toMatchObject({
      status: "FAILED",
      error: "Mailbox full",
      at: new Date(at),
    });
    expect(logs[0]).toMatchObject({ adapter: "EMAIL", status: "FAILED" });
  });
});

describe("replies", () => {
  it("become an EngagementEvent on the matching contact's account", async () => {
    const f = fakeStore({ sender: { contactId: "c1", accountId: "a1" } });
    const { res, logs } = await run(reply, "valid", f.store);
    expect(res).toEqual({
      status: 200,
      body: {
        data: expect.objectContaining({
          matched: true,
          accountId: "a1",
          contactId: "c1",
          engagementEventId: "ev-1",
        }),
      },
    });
    expect(f.writes.replies).toEqual([
      {
        accountId: "a1",
        contactId: "c1",
        channel: "sms",
        title: "SMS reply",
        body: "Yes, call me",
        occurredAt: NOW,
        meta: expect.objectContaining({
          provider: "balloads",
          direction: "IN",
          providerEventId: "evt-9",
        }),
      },
    ]);
    expect(logs[0]).toMatchObject({ adapter: "SMS", direction: "IN", status: "OK" });
  });

  it("from an unknown sender are logged but create no event", async () => {
    const f = fakeStore({ sender: null });
    const { res, logs } = await run(
      { ...reply, event: "email.reply", from: "who@x.zm", subject: "Re: quote" },
      "valid",
      f.store,
    );
    expect(res.status).toBe(200);
    expect(f.writes.replies).toHaveLength(0);
    expect(logs[0]).toMatchObject({
      adapter: "EMAIL",
      status: "OK",
      payload: { outcome: { matched: false } },
    });
  });

  it("a redelivered reply (same eventId) creates no second event", async () => {
    const f = fakeStore({ sender: { contactId: "c1", accountId: "a1" }, seen: ["evt-9"] });
    const { res, logs } = await run(reply, "valid", f.store);
    expect(res.status).toBe(200);
    expect(f.writes.replies).toHaveLength(0);
    expect(logs).toHaveLength(1);
  });
});

describe("bad payloads and storage errors", () => {
  it("a signed but unrecognised payload returns 400 and logs FAILED", async () => {
    const f = fakeStore();
    const { res, logs } = await run({ event: "email.bounce", id: "x" }, "valid", f.store);
    expect(res.status).toBe(400);
    expect(logs[0]).toMatchObject({ adapter: "EMAIL", direction: "IN", status: "FAILED" });
  });

  it("a signed body that is not JSON returns 400 and logs FAILED", async () => {
    const f = fakeStore();
    const { res, logs } = await run("not json", "valid", f.store);
    expect(res.status).toBe(400);
    expect(logs[0]).toMatchObject({ adapter: "SMS", status: "FAILED" });
  });

  it("a storage error returns 500 instead of throwing, logged FAILED", async () => {
    const f = fakeStore({ fail: true });
    const { res, logs } = await run(delivery, "valid", f.store);
    expect(res.status).toBe(500);
    expect(logs[0]).toMatchObject({ status: "FAILED", payload: { error: "db down" } });
  });

  it("a failing log write does not change the response", async () => {
    const f = fakeStore();
    const rawBody = JSON.stringify(delivery);
    const res = await handleBalloAdsWebhook(
      { rawBody, signature: signWebhookBody(rawBody, SECRET) },
      {
        secret: SECRET,
        store: f.store,
        log: async () => {
          throw new Error("db down");
        },
      },
    );
    expect(res.status).toBe(200);
  });
});
