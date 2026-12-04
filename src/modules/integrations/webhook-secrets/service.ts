// integrations module - per-organisation webhook secrets (E12-19): pure logic, unit-tested in
// `service.test.ts`. No database, no environment: the key and the fallback are arguments.

import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

import {
  ROTATION_OVERLAP_HOURS,
  SECRET_PREFIX,
  WEBHOOK_LABEL,
  WEBHOOK_PATH,
  WEBHOOK_SIGNATURE_HEADER,
  type StoredWebhookSecret,
  type WebhookKind,
  type WebhookSecretView,
} from "./types";

/** A new secret: 32 random bytes, base64url, after a recognisable prefix. */
export function newWebhookSecret(): string {
  return SECRET_PREFIX + randomBytes(32).toString("base64url");
}

/** Which row a stored secret belongs to. Bound into the ciphertext, see `encryptSecret`. */
export type SecretOwner = { organisationId: string; kind: WebhookKind };

const VERSION = "v1";

/** The 256-bit AES key from the environment value (any string of 32+ characters). */
function aesKey(key: string): Buffer {
  return createHash("sha256").update(key, "utf8").digest();
}

function aad(owner: SecretOwner): string {
  return `webhook-secret:${owner.organisationId}:${owner.kind}`;
}

/**
 * Encrypts a value for storage: AES-256-GCM with a fresh 12-byte IV, as
 * `v1:<iv>:<tag>:<ciphertext>` (base64url). `context` is authenticated data naming the row the
 * value belongs to, so a value copied onto another row (another organisation) does not decrypt
 * there. Shared by every secret stored at rest: webhook secrets (E12-19), lead source secrets and
 * channel tokens (E13-05).
 */
export function sealValue(value: string, key: string, context: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", aesKey(key), iv);
  cipher.setAAD(Buffer.from(context, "utf8"));
  const data = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [VERSION, iv, tag, data]
    .map((p) => (typeof p === "string" ? p : p.toString("base64url")))
    .join(":");
}

/** The sealed value in clear, or null when it cannot be read (other key, other row, tampered). */
export function openValue(box: string, key: string, context: string): string | null {
  const parts = box.split(":");
  if (parts.length !== 4 || parts[0] !== VERSION) return null;
  try {
    const [iv, tag, data] = parts.slice(1).map((p) => Buffer.from(p, "base64url"));
    if (iv.length !== 12 || tag.length !== 16) return null;
    const decipher = createDecipheriv("aes-256-gcm", aesKey(key), iv);
    decipher.setAAD(Buffer.from(context, "utf8"));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

/** A webhook secret sealed for its row (organisation and webhook), see `sealValue`. */
export function encryptSecret(secret: string, key: string, owner: SecretOwner): string {
  return sealValue(secret, key, aad(owner));
}

/** The stored webhook secret in clear, or null when it cannot be read. */
export function decryptSecret(box: string, key: string, owner: SecretOwner): string | null {
  return openValue(box, key, aad(owner));
}

export type AcceptedSecretsOptions = SecretOwner & {
  /** WEBHOOK_ENCRYPTION_KEY; without it an own secret cannot be read, so it verifies nothing. */
  key: string | undefined;
  /** The environment-wide secret (EMAIL_WEBHOOK_SECRET or BALLOADS_WEBHOOK_SECRET). */
  fallback: string | undefined;
  now: Date;
};

/**
 * The secrets a call for this organisation and webhook may be signed with right now:
 * - no own secret yet: the environment-wide one, if set (the migration path, so a deploy breaks
 *   nothing);
 * - an own secret: it, plus the one it replaced while the rotation overlap lasts. The
 *   environment-wide secret no longer counts, so no other organisation's secret verifies it.
 */
export function acceptedSecrets(
  row: StoredWebhookSecret | null,
  opts: AcceptedSecretsOptions,
): string[] {
  if (!row) return opts.fallback ? [opts.fallback] : [];
  if (!opts.key) return [];
  const out: string[] = [];
  const current = decryptSecret(row.secret, opts.key, opts);
  if (current) out.push(current);
  if (row.previousSecret && row.previousValidUntil && row.previousValidUntil > opts.now) {
    const previous = decryptSecret(row.previousSecret, opts.key, opts);
    if (previous) out.push(previous);
  }
  return out;
}

/**
 * The stored values after making a new secret (`box`, already encrypted). With `keepPrevious`
 * the replaced secret stays valid for ROTATION_OVERLAP_HOURS; without it, it stops at once.
 */
export function rotate(
  row: StoredWebhookSecret | null,
  box: string,
  { keepPrevious, now }: { keepPrevious: boolean; now: Date },
): StoredWebhookSecret {
  const keep = row !== null && keepPrevious;
  return {
    secret: box,
    previousSecret: keep ? row.secret : null,
    previousValidUntil: keep ? new Date(now.getTime() + ROTATION_OVERLAP_HOURS * 3_600_000) : null,
    rotatedAt: now,
  };
}

/**
 * Whether `check` passes for any of the secrets. Every secret is checked, so the time taken
 * does not say which one matched or how many there are to try.
 */
export function verifyWithAny(secrets: readonly string[], check: (secret: string) => boolean) {
  return secrets.map(check).some(Boolean);
}

/** One webhook as Settings shows it. Never includes the secret. */
export function webhookSecretView(
  kind: WebhookKind,
  row: StoredWebhookSecret | null,
  opts: {
    appUrl: string;
    slug: string;
    organisationId: string;
    key: string | undefined;
    fallback: string | undefined;
    now: Date;
  },
): WebhookSecretView {
  const url = `${opts.appUrl.replace(/\/+$/, "")}${WEBHOOK_PATH[kind]}?org=${encodeURIComponent(opts.slug)}`;
  const base = { kind, label: WEBHOOK_LABEL[kind], url, header: WEBHOOK_SIGNATURE_HEADER[kind] };
  if (!row) {
    return {
      ...base,
      source: opts.fallback ? "environment" : "none",
      rotatedAt: null,
      previousValidUntil: null,
      readable: true,
    };
  }
  const owner = { organisationId: opts.organisationId, kind };
  return {
    ...base,
    source: "own",
    rotatedAt: row.rotatedAt,
    previousValidUntil:
      row.previousSecret && row.previousValidUntil && row.previousValidUntil > opts.now
        ? row.previousValidUntil
        : null,
    readable: opts.key !== undefined && decryptSecret(row.secret, opts.key, owner) !== null,
  };
}
