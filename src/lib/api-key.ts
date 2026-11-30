import { createHash, randomBytes } from "node:crypto";

export { bearerToken } from "./auth-routes";

/**
 * API keys (E8-03): `bcrm_` and 32 random bytes. The full key is shown once when it is made;
 * only its SHA-256 is stored, so a leaked database does not leak working keys.
 */
export function generateApiKey(): string {
  return `bcrm_${randomBytes(32).toString("base64url")}`;
}

export function hashApiKey(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}
