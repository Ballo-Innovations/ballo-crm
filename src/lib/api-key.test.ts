import { describe, expect, it } from "vitest";

import { bearerToken, generateApiKey, hashApiKey } from "./api-key";

// E8-03: API keys are random, shown once, and stored only as a hash.

describe("generateApiKey", () => {
  it("makes a long random key with a recognisable prefix", () => {
    const a = generateApiKey();
    const b = generateApiKey();
    expect(a).toMatch(/^bcrm_[A-Za-z0-9_-]{43}$/);
    expect(a).not.toBe(b);
  });
});

describe("hashApiKey", () => {
  it("is a stable SHA-256 hex digest that never contains the key", () => {
    const key = "bcrm_example";
    expect(hashApiKey(key)).toBe(hashApiKey(key));
    expect(hashApiKey(key)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashApiKey(key)).not.toContain("example");
  });
});

describe("bearerToken", () => {
  it("reads the key from an Authorization header", () => {
    expect(bearerToken("Bearer bcrm_abc")).toBe("bcrm_abc");
    expect(bearerToken("bearer   bcrm_abc ")).toBe("bcrm_abc");
  });
  it("is null for anything else", () => {
    expect(bearerToken(null)).toBeNull();
    expect(bearerToken("Basic dXNlcg==")).toBeNull();
    expect(bearerToken("Bearer ")).toBeNull();
  });
});
