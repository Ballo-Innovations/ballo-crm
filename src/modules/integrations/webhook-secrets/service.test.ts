import { describe, expect, it } from "vitest";

import { signPayload, verifySignature } from "../email-inbound/service";
import {
  acceptedSecrets,
  decryptSecret,
  encryptSecret,
  newWebhookSecret,
  rotate,
  verifyWithAny,
  webhookSecretView,
} from "./service";
import { ROTATION_OVERLAP_HOURS, SECRET_PREFIX, type StoredWebhookSecret } from "./types";

// E12-19: per-organisation webhook secrets. Acceptance criteria (docs/04-delivery/03-tickets.csv):
// shown once and stored so it cannot be read back; a request for ?org=<slug> is verified with that
// organisation's secret only; a rotation keeps the old one valid for a stated grace period; the
// environment-wide secret keeps working for an organisation without its own (migration path).

const KEY = "unit-test-webhook-encryption-key-0123456789";
const OTHER_KEY = "another-webhook-encryption-key-9876543210ab";
const ORG_A = { organisationId: "org_a", kind: "BALLOADS" as const };
const ORG_B = { organisationId: "org_b", kind: "BALLOADS" as const };
const NOW = new Date("2026-12-03T10:00:00Z");
const HOUR = 3_600_000;

describe("newWebhookSecret", () => {
  it("is long, random and recognisable", () => {
    const a = newWebhookSecret();
    const b = newWebhookSecret();
    expect(a.startsWith(SECRET_PREFIX)).toBe(true);
    // 32 random bytes as base64url after the prefix.
    expect(a.length).toBe(SECRET_PREFIX.length + 43);
    expect(a).not.toBe(b);
  });
});

describe("encryptSecret / decryptSecret", () => {
  it("round-trips, and the stored text does not contain the secret", () => {
    const secret = newWebhookSecret();
    const box = encryptSecret(secret, KEY, ORG_A);
    expect(box).not.toContain(secret);
    expect(box.startsWith("v1:")).toBe(true);
    expect(decryptSecret(box, KEY, ORG_A)).toBe(secret);
  });

  it("encrypts the same secret differently every time (fresh IV)", () => {
    const secret = newWebhookSecret();
    expect(encryptSecret(secret, KEY, ORG_A)).not.toBe(encryptSecret(secret, KEY, ORG_A));
  });

  it("cannot be read with another key", () => {
    const box = encryptSecret(newWebhookSecret(), KEY, ORG_A);
    expect(decryptSecret(box, OTHER_KEY, ORG_A)).toBeNull();
  });

  it("is bound to its organisation and webhook: a copy on another row does not decrypt", () => {
    const box = encryptSecret(newWebhookSecret(), KEY, ORG_A);
    expect(decryptSecret(box, KEY, ORG_B)).toBeNull();
    expect(decryptSecret(box, KEY, { ...ORG_A, kind: "EMAIL_INBOUND" })).toBeNull();
  });

  it("answers null, never throws, for tampered or malformed text", () => {
    const box = encryptSecret(newWebhookSecret(), KEY, ORG_A);
    const [v, iv, tag, data] = box.split(":");
    const flipped = data.startsWith("A") ? `B${data.slice(1)}` : `A${data.slice(1)}`;
    expect(decryptSecret([v, iv, tag, flipped].join(":"), KEY, ORG_A)).toBeNull();
    expect(decryptSecret("not a box", KEY, ORG_A)).toBeNull();
    expect(decryptSecret("", KEY, ORG_A)).toBeNull();
  });
});

function stored(over: Partial<StoredWebhookSecret> = {}): StoredWebhookSecret {
  return {
    secret: encryptSecret("current-secret", KEY, ORG_A),
    previousSecret: null,
    previousValidUntil: null,
    rotatedAt: NOW,
    ...over,
  };
}

describe("acceptedSecrets", () => {
  it("an organisation without its own secret is verified with the environment-wide one", () => {
    expect(acceptedSecrets(null, { key: KEY, fallback: "env-secret", now: NOW, ...ORG_A })).toEqual(
      ["env-secret"],
    );
  });

  it("without its own secret and without an environment-wide one, nothing is accepted", () => {
    expect(acceptedSecrets(null, { key: KEY, fallback: undefined, now: NOW, ...ORG_A })).toEqual(
      [],
    );
  });

  it("once it has its own secret, the environment-wide one no longer verifies its calls", () => {
    const out = acceptedSecrets(stored(), { key: KEY, fallback: "env-secret", now: NOW, ...ORG_A });
    expect(out).toEqual(["current-secret"]);
  });

  it("after a rotation the previous secret is accepted until the overlap ends, then not", () => {
    const row = stored({
      previousSecret: encryptSecret("old-secret", KEY, ORG_A),
      previousValidUntil: new Date(NOW.getTime() + HOUR),
    });
    const opts = { key: KEY, fallback: "env-secret", ...ORG_A };
    expect(acceptedSecrets(row, { ...opts, now: NOW })).toEqual(["current-secret", "old-secret"]);
    expect(acceptedSecrets(row, { ...opts, now: new Date(NOW.getTime() + HOUR) })).toEqual([
      "current-secret",
    ]);
  });

  it("a stored secret that cannot be decrypted verifies nothing (and never the env fallback)", () => {
    const out = acceptedSecrets(stored(), {
      key: OTHER_KEY,
      fallback: "env-secret",
      now: NOW,
      ...ORG_A,
    });
    expect(out).toEqual([]);
  });

  it("with no encryption key configured, an own secret verifies nothing", () => {
    const out = acceptedSecrets(stored(), {
      key: undefined,
      fallback: "env-secret",
      now: NOW,
      ...ORG_A,
    });
    expect(out).toEqual([]);
  });
});

describe("rotate", () => {
  const current = encryptSecret("current-secret", KEY, ORG_A);

  it("a first secret has no previous one", () => {
    expect(rotate(null, "box", { keepPrevious: true, now: NOW })).toEqual({
      secret: "box",
      previousSecret: null,
      previousValidUntil: null,
      rotatedAt: NOW,
    });
  });

  it(`keeps the replaced secret for ${ROTATION_OVERLAP_HOURS} hours`, () => {
    const out = rotate(stored({ secret: current }), "box", { keepPrevious: true, now: NOW });
    expect(out.secret).toBe("box");
    expect(out.previousSecret).toBe(current);
    expect(out.previousValidUntil).toEqual(new Date(NOW.getTime() + ROTATION_OVERLAP_HOURS * HOUR));
  });

  it("can end the replaced secret at once (a leaked secret)", () => {
    const out = rotate(stored({ secret: current }), "box", { keepPrevious: false, now: NOW });
    expect(out.previousSecret).toBeNull();
    expect(out.previousValidUntil).toBeNull();
  });
});

describe("verifyWithAny", () => {
  const body = '{"event":"sms.delivered"}';
  const check = (s: string) => verifySignature(s, body, signPayload("b", body));

  it("passes when any accepted secret signed the body", () => {
    expect(verifyWithAny(["a", "b"], check)).toBe(true);
  });

  it("fails with no secrets or only wrong ones", () => {
    expect(verifyWithAny([], check)).toBe(false);
    expect(verifyWithAny(["a", "c"], check)).toBe(false);
  });

  it("checks every secret, not stopping at the first match (no timing hint of which one)", () => {
    const seen: string[] = [];
    verifyWithAny(["b", "a", "c"], (s) => {
      seen.push(s);
      return s === "b";
    });
    expect(seen).toEqual(["b", "a", "c"]);
  });
});

describe("webhookSecretView", () => {
  const base = {
    appUrl: "https://api.example.zm/",
    slug: "luangwa",
    now: NOW,
    organisationId: ORG_A.organisationId,
  };

  it("names the address with the organisation's slug and the header", () => {
    const v = webhookSecretView("EMAIL_INBOUND", null, { ...base, fallback: "x", key: KEY });
    expect(v.url).toBe("https://api.example.zm/api/v1/webhooks/email/inbound?org=luangwa");
    expect(v.header).toBe("x-signature");
    expect(v.source).toBe("environment");
    expect(v.rotatedAt).toBeNull();
  });

  it("says none when there is neither an own nor an environment-wide secret", () => {
    const v = webhookSecretView("BALLOADS", null, { ...base, fallback: undefined, key: KEY });
    expect(v.source).toBe("none");
  });

  it("an own secret: when it was made, the overlap still running, never the secret", () => {
    const until = new Date(NOW.getTime() + HOUR);
    const row = stored({
      previousSecret: encryptSecret("old", KEY, ORG_A),
      previousValidUntil: until,
    });
    const v = webhookSecretView("BALLOADS", row, {
      ...base,
      fallback: "x",
      key: KEY,
    });
    expect(v.source).toBe("own");
    expect(v.rotatedAt).toEqual(NOW);
    expect(v.previousValidUntil).toEqual(until);
    expect(v.readable).toBe(true);
    expect(JSON.stringify(v)).not.toContain("current-secret");
    expect(JSON.stringify(v)).not.toContain(row.secret);
  });

  it("hides an overlap that has ended, and flags a secret the key cannot read", () => {
    const row = stored({
      previousSecret: encryptSecret("old", KEY, ORG_A),
      previousValidUntil: new Date(NOW.getTime() - 1),
    });
    const v = webhookSecretView("BALLOADS", row, {
      ...base,
      fallback: "x",
      key: OTHER_KEY,
    });
    expect(v.previousValidUntil).toBeNull();
    expect(v.readable).toBe(false);
  });
});
