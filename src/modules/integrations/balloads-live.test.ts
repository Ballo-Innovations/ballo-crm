import { describe, expect, it } from "vitest";

import {
  allRecipientsAccepted,
  checkBalloAdsSettings,
  isBalloPing,
  parseBalloAdsWebhook,
  parseSmsResponse,
  parseWhatsAppResponse,
} from "./service";

describe("BalloAds live API format", () => {
  const ok = {
    requestId: "req_1",
    channel: "Sms",
    results: [{ recipient: "+260971000222", success: true }],
  };

  it("marks a send every recipient accepted as Sent", () => {
    expect(allRecipientsAccepted(ok)).toBe(true);
    expect(parseSmsResponse(ok)).toEqual({ id: "req_1", status: "SENT" });
    expect(parseWhatsAppResponse({ ...ok, channel: "WhatsApp" }).status).toBe("SENT");
  });

  it("marks a refused recipient as Failed", () => {
    const bad = {
      ...ok,
      results: [{ recipient: "+260971000222", success: false, error: "Invalid number" }],
    };
    expect(allRecipientsAccepted(bad)).toBe(false);
    expect(parseSmsResponse(bad).status).toBe("FAILED");
  });

  it("reads message.delivered and message.failed from the X-Ballo-Event header", () => {
    const body = JSON.stringify({
      requestId: "req_1",
      channel: "Email",
      recipient: "a@b.test",
      success: true,
      timestamp: "2026-12-03T10:00:00Z",
    });
    expect(parseBalloAdsWebhook(body, "message.delivered")).toMatchObject({
      type: "delivery",
      channel: "email",
      messageId: "req_1",
      status: "SENT",
    });
    const failed = JSON.stringify({
      requestId: "req_2",
      channel: "WhatsAppUtility",
      recipient: "+260",
      success: false,
      error: "x",
      timestamp: "2026-12-03T10:00:00Z",
    });
    expect(parseBalloAdsWebhook(failed, "message.failed")).toMatchObject({
      channel: "whatsapp",
      status: "FAILED",
      error: "x",
    });
  });

  it("recognises the portal's test ping", () => {
    expect(isBalloPing(JSON.stringify({ event: "test.ping", message: "hi" }), "test.ping")).toBe(
      true,
    );
    expect(isBalloPing("{}", "message.delivered")).toBe(false);
  });

  it("allows a live key outside production only when BALLOADS_ALLOW_LIVE is on", () => {
    const base = { apiUrl: "https://app-api.balloads.com", apiKey: "ba_live_x", appEnv: "dev" };
    expect(() => checkBalloAdsSettings({ ...base, allowLive: true } as never)).not.toThrow();
  });
});
