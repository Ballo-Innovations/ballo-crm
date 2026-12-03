import { NextResponse } from "next/server";

import { errorResponse } from "@/lib/validation";
import { clientKey, createRateLimiter } from "@/modules/integrations/email-inbound/service";
import { handleLeadWebhook } from "@/modules/leadgen/webhooks/handler";
import {
  LEAD_WEBHOOK_MAX_BYTES,
  LEAD_WEBHOOK_RATE,
  type LeadWebhookResponse,
} from "@/modules/leadgen/webhooks/types";

export const dynamic = "force-dynamic";

/** Per caller address and source; per process, in memory (see createRateLimiter). */
const limiter = createRateLimiter(LEAD_WEBHOOK_RATE);

type Params = { params: Promise<{ source: string }> };

/**
 * Lead source callbacks (E13-05, lead engine spec sections 3 and 7). Public in the middleware
 * (`/api/v1/webhooks/`): each call is verified with the verifier its source declares. The
 * organisation is `?org=<slug>`, or for a platform-wide app (Meta, TikTok) the account id in the
 * payload, looked up in ChannelConnection. `meta` is the Meta app's one callback: it routes each
 * entry to whatsapp, facebook-messenger, instagram-dm, meta-comments or meta-lead-ads.
 * GET answers the `hub.verify_token` subscription challenge.
 */
export async function GET(req: Request, { params }: Params) {
  return receive(req, "GET", (await params).source);
}

export async function POST(req: Request, { params }: Params) {
  return receive(req, "POST", (await params).source);
}

async function receive(req: Request, method: "GET" | "POST", source: string) {
  const limit = limiter.hit(`${clientKey(req.headers)}:${source}`);
  if (!limit.ok) {
    return NextResponse.json(
      { error: { code: "RATE_LIMITED", message: "Too many requests. Try again shortly." } },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } },
    );
  }
  const rawBody = method === "POST" ? await req.text() : "";
  if (Buffer.byteLength(rawBody, "utf8") > LEAD_WEBHOOK_MAX_BYTES) {
    return NextResponse.json(
      { error: { code: "VALIDATION", message: "The payload is too large." } },
      { status: 413 },
    );
  }
  try {
    const res = await handleLeadWebhook({
      method,
      source,
      query: new URL(req.url).searchParams,
      headers: req.headers,
      rawBody,
    });
    return toResponse(res);
  } catch (err) {
    // Never leak database or config details to the caller (errorResponse makes it INTERNAL).
    const { status, body } = errorResponse(err);
    return NextResponse.json(body, { status });
  }
}

function toResponse(res: LeadWebhookResponse): Response {
  if (res.text !== undefined) {
    return new Response(res.text, { status: res.status, headers: res.headers });
  }
  return NextResponse.json(res.body, { status: res.status, headers: res.headers });
}
