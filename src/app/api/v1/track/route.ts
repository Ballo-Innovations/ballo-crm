import { NextResponse } from "next/server";

import { clientKey } from "@/modules/integrations/email-inbound/service";
import { recordPageView } from "@/modules/sitevisits/mutations";

export const dynamic = "force-dynamic";

// Called from an organisation's own website, so from another origin. The body is sent as
// text/plain, which needs no preflight; OPTIONS answers one all the same. No cookies are read
// or set, so any origin may call it: the site key is what names the organisation.
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Max-Age": "86400",
};

/** Page views are small: a path, a title and a few ids. */
const MAX_BYTES = 4_096;

export function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS });
}

/**
 * POST /api/v1/track (E17-06): one page view from the website script. Public: no session and
 * no API key. A wrong key is 404, a malformed body 400, too many 429; everything else is 204
 * whether or not the view was kept, so the script cannot tell who is tracked.
 */
export async function POST(request: Request) {
  const text = await request.text().catch(() => "");
  if (!text || text.length > MAX_BYTES)
    return new NextResponse(null, { status: 400, headers: CORS });
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return new NextResponse(null, { status: 400, headers: CORS });
  }
  const h = request.headers;
  const res = await recordPageView(body, {
    clientKey: clientKey(h),
    doNotTrack: h.get("dnt") === "1" || h.get("sec-gpc") === "1",
  });
  if (res.ok) return new NextResponse(null, { status: 204, headers: CORS });
  if (res.code === "RATE_LIMITED") {
    return new NextResponse(null, {
      status: 429,
      headers: { ...CORS, "Retry-After": String(res.retryAfterSeconds ?? 60) },
    });
  }
  return new NextResponse(null, { status: res.code === "UNKNOWN_KEY" ? 404 : 400, headers: CORS });
}
