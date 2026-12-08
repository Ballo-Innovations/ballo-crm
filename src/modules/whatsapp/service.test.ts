import { describe, expect, it } from "vitest";

import {
  cloudMessageId,
  cloudRecipient,
  cloudTextMessage,
  cloudWebhookEvents,
  graphVersionOf,
  isAlreadyRegistered,
  isOutsideWindow,
  metaFailureMessage,
  numberHealth,
  signupAvailable,
  twoStepPin,
} from "./service";

describe("graphVersionOf", () => {
  it("reads the version from the Graph base URL", () => {
    expect(graphVersionOf("https://graph.facebook.com/v22.0/")).toBe("v22.0");
  });
  it("falls back when there is none", () => {
    expect(graphVersionOf(undefined)).toBe("v21.0");
    expect(graphVersionOf("https://graph.facebook.com")).toBe("v21.0");
  });
});

describe("signupAvailable", () => {
  it("needs the encryption key in every mode", () => {
    expect(signupAvailable({ mode: "mock", key: null })).toBe(false);
    expect(signupAvailable({ mode: "mock", key: "k" })).toBe(true);
  });
  it("needs the app, its secret and the config id in live mode", () => {
    const base = { mode: "live" as const, key: "k", appId: "1", appSecret: "s" };
    expect(signupAvailable(base)).toBe(false);
    expect(signupAvailable({ ...base, configId: "c" })).toBe(true);
  });
});

describe("Meta answers", () => {
  it("uses Meta's own message for a failure", () => {
    expect(metaFailureMessage({ error: { message: "Invalid code" } })).toBe("Invalid code");
    expect(metaFailureMessage("nope", "Fallback")).toBe("Fallback");
  });
  it("treats an already registered number as registered", () => {
    expect(isAlreadyRegistered(400, { error: { code: 133010 } })).toBe(true);
    expect(isAlreadyRegistered(400, { error: { message: "Number already registered" } })).toBe(
      true,
    );
    expect(isAlreadyRegistered(400, { error: { code: 100 } })).toBe(false);
    expect(isAlreadyRegistered(500, { error: { code: 133010 } })).toBe(false);
  });
  it("recognises a send outside the 24-hour window", () => {
    expect(isOutsideWindow({ error: { code: 131047 } })).toBe(true);
    expect(isOutsideWindow({ error: { code: 131026 } })).toBe(false);
  });
  it("reads the sent message id", () => {
    expect(cloudMessageId({ messages: [{ id: "wamid.1" }] })).toBe("wamid.1");
    expect(cloudMessageId({})).toBeNull();
  });
});

describe("cloudTextMessage", () => {
  it("sends digits only and puts the title in bold above the body", () => {
    expect(cloudTextMessage("+260 97 123-4567", "Hello", "Quote")).toEqual({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: "260971234567",
      type: "text",
      text: { preview_url: true, body: "*Quote*\nHello" },
    });
  });
  it("leaves out an empty title", () => {
    expect(cloudTextMessage("260971234567", " Hi ", "").text.body).toBe("Hi");
    expect(cloudRecipient("+1 (555) 010")).toBe("1555010");
  });
});

describe("twoStepPin", () => {
  it("keeps a six-digit PIN and makes one otherwise", () => {
    expect(twoStepPin("123456", () => 0.5)).toBe("123456");
    expect(twoStepPin("12a456", () => 0.000042)).toBe("000042");
    expect(twoStepPin(null, () => 0.999999)).toBe("999999");
  });
});

describe("numberHealth", () => {
  const now = new Date("2026-12-08T00:00:00Z");
  it("is connected without an expiry or with weeks left", () => {
    expect(numberHealth(null, now)).toBe("CONNECTED");
    expect(numberHealth(new Date("2027-01-30T00:00:00Z"), now)).toBe("CONNECTED");
  });
  it("warns in the last week and after expiry", () => {
    expect(numberHealth(new Date("2026-12-10T00:00:00Z"), now)).toBe("EXPIRING");
    expect(numberHealth(new Date("2026-12-07T00:00:00Z"), now)).toBe("EXPIRED");
  });
});

describe("cloudWebhookEvents", () => {
  const value = (v: Record<string, unknown>) => ({
    object: "whatsapp_business_account",
    entry: [
      {
        id: "waba-1",
        changes: [
          { field: "messages", value: { metadata: { phone_number_id: "555" }, ...v } },
          { field: "account_update", value: {} },
        ],
      },
    ],
  });

  it("reads inbound messages as replies from a +number", () => {
    const out = cloudWebhookEvents(
      value({
        messages: [
          {
            id: "wamid.a",
            from: "260971234567",
            timestamp: "1765152000",
            type: "text",
            text: { body: "Yes please" },
          },
          {
            id: "wamid.b",
            from: "260971234567",
            type: "interactive",
            interactive: { button_reply: { title: "Call me" } },
          },
          { id: "wamid.c", from: "260971234567", type: "image", image: { caption: "Our site" } },
          { id: "wamid.d", from: "260971234567", type: "sticker" },
        ],
      }),
    );
    expect(out).toHaveLength(1);
    expect(out[0].phoneNumberId).toBe("555");
    expect(out[0].events).toEqual([
      {
        type: "reply",
        channel: "whatsapp",
        eventId: "wamid.a",
        from: "+260971234567",
        body: "Yes please",
        at: "2025-12-08T00:00:00.000Z",
      },
      expect.objectContaining({ eventId: "wamid.b", body: "Call me" }),
      expect.objectContaining({ eventId: "wamid.c", body: "[image] Our site" }),
      expect.objectContaining({ eventId: "wamid.d", body: "[sticker]" }),
    ]);
  });

  it("reads statuses as delivery receipts; read counts as delivered", () => {
    const out = cloudWebhookEvents(
      value({
        statuses: [
          { id: "wamid.1", status: "read", timestamp: "1765152000" },
          {
            id: "wamid.2",
            status: "failed",
            errors: [{ code: 131026, title: "Message undeliverable" }],
          },
        ],
      }),
    );
    expect(out[0].events).toEqual([
      expect.objectContaining({ type: "delivery", messageId: "wamid.1", status: "DELIVERED" }),
      expect.objectContaining({
        messageId: "wamid.2",
        status: "FAILED",
        error: "Message undeliverable",
      }),
    ]);
  });

  it("ignores anything that is not a messages change", () => {
    expect(cloudWebhookEvents({ entry: [{ changes: [{ field: "x", value: {} }] }] })).toEqual([]);
    expect(cloudWebhookEvents(null)).toEqual([]);
  });
});
