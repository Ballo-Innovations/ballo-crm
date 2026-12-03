import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Lipila callback signatures (E12-10). UNVERIFIED: Lipila's own documentation does not say
 * whether callbacks are signed. payrail 0.1.3 (src/providers/lipila/webhook.rs) verifies them
 * the Standard Webhooks way, so that is what we check when LIPILA_WEBHOOK_SECRET is set:
 *
 *   headers   webhook-id, webhook-timestamp (unix seconds), webhook-signature
 *   signed    `${id}.${timestamp}.${rawBody}`
 *   key       the secret, base64-decoded (a `whsec_` prefix, as Standard Webhooks writes it, is
 *             dropped first; payrail does not mention one)
 *   signature `v1,<base64 HMAC-SHA256>`, several separated by spaces
 *   tolerance 300 seconds either way
 *
 * A valid signature is never enough to mark a payment paid: the route always asks Lipila for
 * the status itself before confirming (see the billing module).
 */
export const LIPILA_WEBHOOK_HEADERS = {
  id: "webhook-id",
  timestamp: "webhook-timestamp",
  signature: "webhook-signature",
} as const;

export const LIPILA_WEBHOOK_TOLERANCE_SECONDS = 300;

export type LipilaSignatureHeaders = {
  id: string | null;
  timestamp: string | null;
  signature: string | null;
};

function secretKey(secret: string): Buffer | null {
  const raw = secret.trim().replace(/^whsec_/, "");
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(raw)) return null;
  const key = Buffer.from(raw, "base64");
  return key.length > 0 ? key : null;
}

/** `v1,<base64>` for this callback: what Lipila (as payrail assumes) and our mock send. */
export function signLipilaCallback(
  id: string,
  timestamp: string,
  rawBody: string,
  secret: string,
): string {
  const key = secretKey(secret);
  if (!key) throw new Error("The Lipila webhook secret is not base64.");
  const mac = createHmac("sha256", key).update(`${id}.${timestamp}.${rawBody}`, "utf8");
  return `v1,${mac.digest("base64")}`;
}

/** True only when a secret is set and one of the signatures matches, within the tolerance. */
export function verifyLipilaSignature(
  headers: LipilaSignatureHeaders,
  rawBody: string,
  secret: string | null | undefined,
  now: Date = new Date(),
): boolean {
  const { id, timestamp, signature } = headers;
  if (!secret || !id || !timestamp || !signature) return false;
  if (!/^\d{1,12}$/.test(timestamp)) return false;
  const age = Math.abs(Math.floor(now.getTime() / 1000) - Number(timestamp));
  if (age > LIPILA_WEBHOOK_TOLERANCE_SECONDS) return false;
  if (!secretKey(secret)) return false;
  const expected = Buffer.from(signLipilaCallback(id, timestamp, rawBody, secret));
  return signature
    .split(/\s+/)
    .filter(Boolean)
    .some((given) => {
      const candidate = Buffer.from(given);
      return candidate.length === expected.length && timingSafeEqual(candidate, expected);
    });
}
