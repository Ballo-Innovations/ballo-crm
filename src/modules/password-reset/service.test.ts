import { describe, expect, it } from "vitest";

import {
  RESET_TOKEN_TTL_MS,
  hashResetToken,
  newResetToken,
  resetExpiry,
  resetTokenState,
} from "./service";

const NOW = new Date("2026-12-02T10:00:00Z");

describe("newResetToken", () => {
  it("makes a long url-safe token, different every time", () => {
    const a = newResetToken();
    const b = newResetToken();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(a).not.toBe(b);
  });
});

describe("hashResetToken", () => {
  it("is a stable SHA-256 hex digest that does not contain the token", () => {
    const token = newResetToken();
    const hash = hashResetToken(token);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hashResetToken(token)).toBe(hash);
    expect(hash).not.toContain(token);
    expect(hashResetToken(`${token}x`)).not.toBe(hash);
  });
});

describe("resetExpiry", () => {
  it("is 30 minutes after now", () => {
    expect(RESET_TOKEN_TTL_MS).toBe(30 * 60_000);
    expect(resetExpiry(NOW).toISOString()).toBe("2026-12-02T10:30:00.000Z");
  });
});

describe("resetTokenState", () => {
  const expiresAt = resetExpiry(NOW);
  it("is invalid when there is no row", () => {
    expect(resetTokenState(null, NOW)).toBe("invalid");
  });
  it("is valid before expiry and unused", () => {
    expect(resetTokenState({ expiresAt, usedAt: null }, NOW)).toBe("valid");
  });
  it("is expired at or after expiry", () => {
    expect(resetTokenState({ expiresAt, usedAt: null }, expiresAt)).toBe("expired");
  });
  it("is used once used, even before expiry", () => {
    expect(resetTokenState({ expiresAt, usedAt: NOW }, NOW)).toBe("used");
  });
});
