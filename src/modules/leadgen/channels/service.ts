// leadgen module - connecting channel accounts (E13-05): pure logic, unit-tested in
// service.test.ts. The OAuth `state` that ties a provider's callback to the admin who started it,
// and when a token needs attention.

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

import { OAUTH_PROVIDERS, type OAuthProvider } from "../webhooks/types";

/** How long an admin has to finish granting access at the provider. */
export const OAUTH_STATE_TTL_SECONDS = 10 * 60;

/** A token that expires within this many days is renewed, or marked as needing attention. */
export const TOKEN_WARNING_DAYS = 7;

/** The browser cookie holding the state's nonce, so a callback must come back to the same browser. */
export const OAUTH_NONCE_COOKIE = "ballo_channel_oauth";

export type OAuthState = {
  organisationId: string;
  userId: string;
  provider: OAuthProvider;
  nonce: string;
  /** Unix seconds after which the state is refused. */
  expires: number;
};

function mac(secret: string, data: string): string {
  return createHmac("sha256", `channel-oauth:${secret}`).update(data, "utf8").digest("base64url");
}

export function newNonce(): string {
  return randomBytes(16).toString("base64url");
}

/** `<payload>.<mac>`, both base64url: tamper-evident, readable by the callback only. */
export function signOAuthState(state: OAuthState, secret: string): string {
  const payload = Buffer.from(
    JSON.stringify({
      o: state.organisationId,
      u: state.userId,
      p: state.provider,
      n: state.nonce,
      e: state.expires,
    }),
    "utf8",
  ).toString("base64url");
  return `${payload}.${mac(secret, payload)}`;
}

/** The state, or null when it is forged, expired or not ours. */
export function verifyOAuthState(
  raw: string | null | undefined,
  secret: string,
  nowSeconds: number,
): OAuthState | null {
  if (!raw) return null;
  const [payload, sig, extra] = raw.split(".");
  if (!payload || !sig || extra !== undefined) return null;
  const want = Buffer.from(mac(secret, payload));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    const v = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Record<
      string,
      unknown
    >;
    const provider = OAUTH_PROVIDERS.find((p) => p === v.p);
    if (
      typeof v.o !== "string" ||
      typeof v.u !== "string" ||
      typeof v.n !== "string" ||
      typeof v.e !== "number" ||
      !provider
    ) {
      return null;
    }
    if (v.e < nowSeconds) return null;
    return { organisationId: v.o, userId: v.u, provider, nonce: v.n, expires: v.e };
  } catch {
    return null;
  }
}

/** Whether a token is about to expire (or has): within TOKEN_WARNING_DAYS of `now`. */
export function tokenExpiring(expiresAt: Date | null, now: Date): boolean {
  if (!expiresAt) return false;
  return expiresAt.getTime() - now.getTime() <= TOKEN_WARNING_DAYS * 86_400_000;
}

export function isOAuthProvider(v: string): v is OAuthProvider {
  return (OAUTH_PROVIDERS as readonly string[]).includes(v);
}
