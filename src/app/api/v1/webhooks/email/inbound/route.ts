import { NextResponse } from "next/server";

import { getEnv } from "@/lib/env";
import { organisationIdForSlug } from "@/lib/organisation";
import { errorResponse } from "@/lib/validation";
import { handleInboundEmail } from "@/modules/integrations/email-inbound/handler";
import {
  clientKey,
  createRateLimiter,
  MAX_BODY_BYTES,
  SIGNATURE_HEADER,
} from "@/modules/integrations/email-inbound/service";

export const dynamic = "force-dynamic";

/** 60 calls a minute per caller IP; per process, in memory (see createRateLimiter). */
const limiter = createRateLimiter({ limit: 60, windowMs: 60_000 });

/** The configured secret, or null when the environment is not valid (answered as a plain 500). */
function webhookSecret(): string | null {
  try {
    return getEnv().EMAIL_WEBHOOK_SECRET;
  } catch {
    return null;
  }
}

/**
 * Inbound email webhook (E9-03, TC-74). Public in the middleware (`/api/v1/webhooks/`), so it
 * checks its own HMAC: header `x-signature: sha256=<hex HMAC-SHA256 of the raw body>` keyed with
 * EMAIL_WEBHOOK_SECRET. Body: `{ from, subject, text?, messageId?, receivedAt? }`.
 * The organisation is named in the address: `/api/v1/webhooks/email/inbound?org=<slug>`
 * (ADR-005); an unknown one is answered exactly like a bad signature.
 */
export async function POST(request: Request) {
  const limit = limiter.hit(clientKey(request.headers));
  if (!limit.ok) {
    return NextResponse.json(
      { error: { code: "RATE_LIMITED", message: "Too many requests. Try again shortly." } },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } },
    );
  }

  const rawBody = await request.text();
  if (Buffer.byteLength(rawBody, "utf8") > MAX_BODY_BYTES) {
    return NextResponse.json(
      { error: { code: "VALIDATION", message: "The email is too large." } },
      { status: 413 },
    );
  }

  const secret = webhookSecret();
  if (!secret) {
    return NextResponse.json(
      { error: { code: "INTERNAL", message: "Something went wrong. Try again." } },
      { status: 500 },
    );
  }

  try {
    const result = await handleInboundEmail({
      organisationId: await organisationIdForSlug(new URL(request.url).searchParams.get("org")),
      rawBody,
      signature: request.headers.get(SIGNATURE_HEADER),
      secret,
    });
    return NextResponse.json(result.body, { status: result.status, headers: result.headers });
  } catch (err) {
    // Never leak database or config details to the caller (errorResponse makes it INTERNAL).
    const { status, body } = errorResponse(err);
    return NextResponse.json(body, { status });
  }
}
