// password-reset module - self-service reset links. Pure helpers only.

import { createHash, randomBytes } from "node:crypto";

/** A reset link works for 30 minutes. */
export const RESET_TOKEN_TTL_MS = 30 * 60_000;

export type ResetTokenState = "valid" | "expired" | "used" | "invalid";

/** 32 random bytes, base64url: the secret that goes in the emailed link and nowhere else. */
export function newResetToken(): string {
  return randomBytes(32).toString("base64url");
}

/** What the database keeps instead of the token: its SHA-256, so a leaked table opens nothing. */
export function hashResetToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function resetExpiry(now: Date): Date {
  return new Date(now.getTime() + RESET_TOKEN_TTL_MS);
}

/** Used beats expired: a link that already worked says so, whatever the time. */
export function resetTokenState(
  row: { expiresAt: Date; usedAt: Date | null } | null,
  now: Date,
): ResetTokenState {
  if (!row) return "invalid";
  if (row.usedAt) return "used";
  if (now.getTime() >= row.expiresAt.getTime()) return "expired";
  return "valid";
}
