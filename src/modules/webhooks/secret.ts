// webhooks module - the signing secret at rest. It has to be read back to sign each delivery,
// so it is encrypted (AES-256-GCM) rather than hashed, with only its last four characters kept
// in clear for the settings list.

import "server-only";

import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

import { AppError } from "@/lib/errors";

function key(): Buffer {
  // The lead engine's encryption key when set, otherwise the app's own secret; never logged.
  const base = process.env.LEADGEN_ENCRYPTION_KEY || process.env.AUTH_SECRET;
  if (!base) throw new AppError("CONFLICT", "Webhooks can't be set up on this server yet.");
  return createHash("sha256").update(`ballocrm-webhooks:${base}`).digest();
}

export function sealSecret(secret: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const body = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
  return ["v1", iv, cipher.getAuthTag(), body]
    .map((p) => (typeof p === "string" ? p : p.toString("base64url")))
    .join(".");
}

export function openSecret(sealed: string): string {
  const [v, iv, tag, body] = sealed.split(".");
  if (v !== "v1" || !iv || !tag || !body) throw new Error("unreadable webhook secret");
  const decipher = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64url"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([
    decipher.update(Buffer.from(body, "base64url")),
    decipher.final(),
  ]).toString("utf8");
}
