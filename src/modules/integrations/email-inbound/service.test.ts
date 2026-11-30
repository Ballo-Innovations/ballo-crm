import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";

import { guardRoute, isPublicPath } from "@/lib/auth-routes";

import {
  clientKey,
  createRateLimiter,
  emailTitle,
  senderEmail,
  signPayload,
  verifySignature,
} from "./service";
import { inboundEmailSchema } from "./types";

// E9-03: HMAC check, sender parsing and the rate limit, from the ticket's acceptance criteria.
const SECRET = "test-secret";
const BODY = JSON.stringify({ from: "ruth@kafue.example", subject: "Re: DRaaS" });
const hex = createHmac("sha256", SECRET).update(BODY).digest("hex");

describe("verifySignature", () => {
  it("accepts the HMAC-SHA256 of the raw body, with or without the sha256= prefix", () => {
    expect(signPayload(SECRET, BODY)).toBe(`sha256=${hex}`);
    expect(verifySignature(SECRET, BODY, `sha256=${hex}`)).toBe(true);
    expect(verifySignature(SECRET, BODY, hex.toUpperCase())).toBe(true);
  });

  it("rejects a missing, malformed or wrong signature", () => {
    expect(verifySignature(SECRET, BODY, null)).toBe(false);
    expect(verifySignature(SECRET, BODY, undefined)).toBe(false);
    expect(verifySignature(SECRET, BODY, "")).toBe(false);
    expect(verifySignature(SECRET, BODY, "sha256=abc")).toBe(false);
    expect(verifySignature(SECRET, BODY, `sha256=${"0".repeat(64)}`)).toBe(false);
    expect(verifySignature("other-secret", BODY, `sha256=${hex}`)).toBe(false);
  });

  it("rejects a signature for a different body (tampered payload)", () => {
    expect(verifySignature(SECRET, `${BODY} `, `sha256=${hex}`)).toBe(false);
  });

  it("never verifies without a secret", () => {
    expect(verifySignature("", BODY, signPayload("", BODY))).toBe(false);
  });
});

describe("senderEmail", () => {
  it("reads a bare or named address, lower-cased", () => {
    expect(senderEmail("Ruth@Kafue.Example")).toBe("ruth@kafue.example");
    expect(senderEmail("Ruth Phiri <ruth@kafue.example>")).toBe("ruth@kafue.example");
  });

  it("returns null when there is no address", () => {
    expect(senderEmail("Ruth Phiri")).toBeNull();
    expect(senderEmail("<not an email>")).toBeNull();
  });
});

describe("emailTitle", () => {
  it("uses the subject, shortened, or a plain label", () => {
    expect(emailTitle(" Re: DRaaS ")).toBe("Re: DRaaS");
    expect(emailTitle("")).toBe("Email received");
    expect(emailTitle("x".repeat(200))).toHaveLength(120);
  });
});

describe("inboundEmailSchema", () => {
  it("needs a sender and defaults the subject", () => {
    expect(inboundEmailSchema.parse({ from: "a@b.zm" })).toEqual({ from: "a@b.zm", subject: "" });
    expect(inboundEmailSchema.safeParse({ subject: "hi" }).success).toBe(false);
    expect(inboundEmailSchema.safeParse({ from: "a@b.zm", receivedAt: "yesterday" }).success).toBe(
      false,
    );
  });
});

describe("rate limit", () => {
  it("allows `limit` calls per window per caller, then says when to retry", () => {
    const limiter = createRateLimiter({ limit: 2, windowMs: 60_000 });
    expect(limiter.hit("a", 0)).toEqual({ ok: true });
    expect(limiter.hit("a", 1000)).toEqual({ ok: true });
    expect(limiter.hit("a", 2000)).toEqual({ ok: false, retryAfterSeconds: 58 });
    expect(limiter.hit("b", 2000)).toEqual({ ok: true });
    expect(limiter.hit("a", 60_000)).toEqual({ ok: true });
  });

  it("sweeps expired windows when many callers have been seen", () => {
    const limiter = createRateLimiter({ limit: 1, windowMs: 1000 });
    for (let i = 0; i <= 10_001; i++) limiter.hit(`ip${i}`, 0);
    expect(limiter.hit("ip0", 5000)).toEqual({ ok: true });
    expect(limiter.hit("ip0", 5001)).toEqual({ ok: false, retryAfterSeconds: 1 });
  });

  it("keys callers by the first forwarded IP", () => {
    const h = (o: Record<string, string>) => ({ get: (n: string) => o[n] ?? null });
    expect(clientKey(h({ "x-forwarded-for": "10.0.0.1, 172.16.0.1" }))).toBe("10.0.0.1");
    expect(clientKey(h({ "x-real-ip": "10.0.0.2" }))).toBe("10.0.0.2");
    expect(clientKey(h({}))).toBe("unknown");
  });
});

describe("route access", () => {
  it("lets the webhook through the middleware without a session; it checks its own HMAC", () => {
    expect(isPublicPath("/api/v1/webhooks/email/inbound")).toBe(true);
    expect(guardRoute("/api/v1/webhooks/email/inbound", "", false)).toEqual({ kind: "next" });
    expect(guardRoute("/api/v1/health", "", false)).toEqual({ kind: "next" });
  });
});
