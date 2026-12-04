// quotes module - the public link's token (E15-04). Server only: it uses node:crypto.

import { createHash, randomBytes } from "node:crypto";

/** 24 random bytes as base64url: the secret in /quote/<token>. */
export const newQuoteToken = () => randomBytes(24).toString("base64url");

/** The link's token is never stored: only this hash, so a database leak gives no live links. */
export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** A token is base64url from 24 random bytes; anything else is not worth a lookup. */
export function looksLikeToken(token: string): boolean {
  return /^[\w-]{20,100}$/.test(token);
}
