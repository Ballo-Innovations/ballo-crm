import { NextResponse } from "next/server";

import { organisationIdForSlug } from "@/lib/organisation";
import { errorResponse } from "@/lib/validation";
import { handleInboundEmail } from "@/modules/integrations/email-inbound/handler";
import {
  clientKey,
  createRateLimiter,
  MAX_BODY_BYTES,
  SIGNATURE_HEADER,
} from "@/modules/integrations/email-inbound/service";
import { acceptedWebhookSecrets } from "@/modules/integrations/webhook-secrets/queries";

export const dynamic = "force-dynamic";

/** 60 calls a minute per caller IP; per process, in memory (see createRateLimiter). */
const limiter = createRateLimiter({ limit: 60, windowMs: 60_000 });

/**
 * Inbound email webhook (E9-03, TC-74). Public in the middleware (`/api/v1/webhooks/`), so it
 * checks its own HMAC: header `x-signature: sha256=<hex HMAC-SHA256 of the raw body>` keyed with
 * the organisation's own secret from Settings (E12-19), or EMAIL_WEBHOOK_SECRET while it has
 * none. Body: `{ from, subject, text?, messageId?, receivedAt? }`.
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

  try {
    const organisationId = await organisationIdForSlug(
      new URL(request.url).searchParams.get("org"),
    );
    // Only this organisation's secrets: one organisation's secret never verifies another's call.
    const secrets = organisationId
      ? await acceptedWebhookSecrets(organisationId, "EMAIL_INBOUND")
      : [];
    const result = await handleInboundEmail({
      organisationId,
      rawBody,
      signature: request.headers.get(SIGNATURE_HEADER),
      secret: secrets,
    });
    return NextResponse.json(result.body, { status: result.status, headers: result.headers });
  } catch (err) {
    // Never leak database or config details to the caller (errorResponse makes it INTERNAL).
    const { status, body } = errorResponse(err);
    return NextResponse.json(body, { status });
  }
}
