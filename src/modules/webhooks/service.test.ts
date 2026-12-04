import { createHmac } from "node:crypto";

import { describe, expect, it } from "vitest";

import { verifyWebhookSignature } from "@/modules/integrations/service";

import {
  MAX_ATTEMPTS,
  anyPrivate,
  buildPayload,
  checkEndpointUrl,
  delivered,
  generateWebhookSecret,
  nextAttemptAt,
  signatureHeader,
  stageEvents,
} from "./service";
import { endpointInputSchema } from "./types";

// E18-05: signing, backoff and the address check are pure rules.
const NOW = new Date("2031-03-01T10:00:00Z");
const mins = (d: Date | null) => (d ? (d.getTime() - NOW.getTime()) / 60_000 : null);

describe("signatureHeader", () => {
  it("is sha256= and the hex HMAC-SHA256 of the raw body with the secret", () => {
    const body = '{"id":"evt_1","type":"deal.won"}';
    const expected = createHmac("sha256", "whsec_abc").update(body).digest("hex");
    expect(signatureHeader(body, "whsec_abc")).toBe(`sha256=${expected}`);
  });

  it("is what our own inbound check accepts, and a changed body or secret fails it", () => {
    const body = '{"a":1}';
    const header = signatureHeader(body, "s1");
    expect(verifyWebhookSignature(body, header, "s1")).toBe(true);
    expect(verifyWebhookSignature('{"a":2}', header, "s1")).toBe(false);
    expect(verifyWebhookSignature(body, header, "s2")).toBe(false);
  });

  it("a new secret is long, random and prefixed", () => {
    const a = generateWebhookSecret();
    expect(a).toMatch(/^whsec_[A-Za-z0-9_-]{32}$/);
    expect(generateWebhookSecret()).not.toBe(a);
  });
});

describe("nextAttemptAt (backoff)", () => {
  it("waits 1, 5, 30, 120 and 720 minutes, then stops", () => {
    expect([1, 2, 3, 4, 5].map((n) => mins(nextAttemptAt(n, NOW)))).toEqual([1, 5, 30, 120, 720]);
    expect(nextAttemptAt(MAX_ATTEMPTS, NOW)).toBeNull();
    expect(nextAttemptAt(MAX_ATTEMPTS + 3, NOW)).toBeNull();
    expect(MAX_ATTEMPTS).toBe(6);
  });

  it("only a 2xx answer counts as delivered; a redirect does not", () => {
    expect([200, 201, 204, 299].every(delivered)).toBe(true);
    expect([199, 301, 302, 400, 410, 500, 503].some(delivered)).toBe(false);
  });
});

describe("checkEndpointUrl (the address check)", () => {
  it("accepts a public https address", () => {
    expect(checkEndpointUrl("https://hooks.kafue.example/crm?x=1")).toMatchObject({ ok: true });
    expect(checkEndpointUrl("https://8.8.8.8/hook")).toMatchObject({ ok: true });
  });

  it.each([
    ["http://hooks.kafue.example/crm", "NOT_HTTPS"],
    ["ftp://hooks.kafue.example", "NOT_HTTPS"],
    ["not a url", "INVALID_URL"],
    ["https://user:pw@hooks.kafue.example", "CREDENTIALS"],
    ["https://localhost/hook", "PRIVATE_ADDRESS"],
    ["https://api.localhost/hook", "PRIVATE_ADDRESS"],
    ["https://127.0.0.1/hook", "PRIVATE_ADDRESS"],
    ["https://10.0.0.5/hook", "PRIVATE_ADDRESS"],
    ["https://172.20.1.1/hook", "PRIVATE_ADDRESS"],
    ["https://192.168.1.10/hook", "PRIVATE_ADDRESS"],
    ["https://169.254.169.254/latest", "PRIVATE_ADDRESS"],
    ["https://[::1]/hook", "PRIVATE_ADDRESS"],
    ["https://[fd00::1]/hook", "PRIVATE_ADDRESS"],
    ["https://[::ffff:127.0.0.1]/hook", "PRIVATE_ADDRESS"],
  ])("refuses %s (%s)", (url, reason) => {
    expect(checkEndpointUrl(url)).toEqual({ ok: false, reason });
  });

  it("a name that resolves to any private address is refused", () => {
    expect(anyPrivate(["93.184.216.34"])).toBe(false);
    expect(anyPrivate(["93.184.216.34", "10.1.2.3"])).toBe(true);
    expect(anyPrivate(["::1"])).toBe(true);
  });
});

describe("events and payload", () => {
  it("a stage move sends stage_changed, plus won or lost when it closes", () => {
    expect(stageEvents("PROPOSE")).toEqual(["deal.stage_changed"]);
    expect(stageEvents("CLOSED_WON")).toEqual(["deal.stage_changed", "deal.won"]);
    expect(stageEvents("CLOSED_LOST")).toEqual(["deal.stage_changed", "deal.lost"]);
  });

  it("the payload has id, type, ISO time and the record, with dates and BigInt as strings", () => {
    const p = buildPayload("evt_1", "deal.won", NOW, {
      deal: { id: "d1", amount: 500, closeDate: NOW, big: BigInt(9) },
    });
    expect(p).toEqual({
      id: "evt_1",
      type: "deal.won",
      time: "2031-03-01T10:00:00.000Z",
      data: { deal: { id: "d1", amount: 500, closeDate: "2031-03-01T10:00:00.000Z", big: "9" } },
    });
  });

  it("an endpoint needs at least one event from the list", () => {
    expect(endpointInputSchema.safeParse({ url: "https://x.example", events: [] }).success).toBe(
      false,
    );
    expect(
      endpointInputSchema.safeParse({ url: "https://x.example", events: ["deal.eaten"] }).success,
    ).toBe(false);
    expect(
      endpointInputSchema.safeParse({ url: "https://x.example", events: ["deal.won"] }).success,
    ).toBe(true);
  });
});
