// integrations module - inbound email webhook (E9-03): pure logic, unit-tested in
// `service.test.ts`. No database, no network.

import { createHmac, timingSafeEqual } from "node:crypto";

/** Header carrying `sha256=<hex HMAC-SHA256 of the raw body>`, keyed with EMAIL_WEBHOOK_SECRET. */
export const SIGNATURE_HEADER = "x-signature";
const PREFIX = "sha256=";

/** Bodies above this are refused before any work (413). */
export const MAX_BODY_BYTES = 256 * 1024;

/** The signature a sender puts in the header for this body. */
export function signPayload(secret: string, rawBody: string): string {
  return PREFIX + createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
}

/**
 * Whether the header is the right HMAC for this exact body. Constant-time: compares fixed-length
 * digests with `timingSafeEqual`, so the time taken says nothing about how much matched.
 */
export function verifySignature(
  secret: string,
  rawBody: string,
  header: string | null | undefined,
): boolean {
  if (!secret || !header) return false;
  const given = header.trim().toLowerCase();
  const hex = given.startsWith(PREFIX) ? given.slice(PREFIX.length) : given;
  if (!/^[0-9a-f]{64}$/.test(hex)) return false;
  const expected = createHmac("sha256", secret).update(rawBody, "utf8").digest();
  return timingSafeEqual(expected, Buffer.from(hex, "hex"));
}

const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

/** The sender's address, lower-cased, from "a@b.zm" or "Name <a@b.zm>"; null if there is none. */
export function senderEmail(from: string): string | null {
  const angled = /<([^<>]+)>\s*$/.exec(from);
  const address = (angled ? angled[1] : from).trim().toLowerCase();
  return EMAIL.test(address) ? address : null;
}

/** The event title for an email: its subject, or a plain label without one. */
export function emailTitle(subject: string): string {
  const s = subject.trim();
  if (!s) return "Email received";
  return s.length > 120 ? `${s.slice(0, 117)}...` : s;
}

/** Who is calling, for the rate limit: the first X-Forwarded-For hop, else X-Real-IP. */
export function clientKey(headers: { get(name: string): string | null }): string {
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || headers.get("x-real-ip")?.trim() || "unknown";
}

export type RateLimiter = {
  /** Counts one request for `key`; says whether it is allowed and, if not, when to retry. */
  hit(key: string, now?: number): { ok: true } | { ok: false; retryAfterSeconds: number };
};

/**
 * A small fixed-window limiter, in memory (security doc: "Rate-limit public routes (simple
 * in-memory)"). Per process: with several app instances each keeps its own count, which is
 * fine for a webhook. Expired windows are swept when the map grows.
 */
export function createRateLimiter({
  limit,
  windowMs,
}: {
  limit: number;
  windowMs: number;
}): RateLimiter {
  const windows = new Map<string, { start: number; count: number }>();
  return {
    hit(key, now = Date.now()) {
      if (windows.size > 10_000) {
        for (const [k, w] of windows) if (now - w.start >= windowMs) windows.delete(k);
      }
      const w = windows.get(key);
      if (!w || now - w.start >= windowMs) {
        windows.set(key, { start: now, count: 1 });
        return { ok: true };
      }
      if (w.count >= limit) {
        return { ok: false, retryAfterSeconds: Math.ceil((w.start + windowMs - now) / 1000) };
      }
      w.count += 1;
      return { ok: true };
    },
  };
}
