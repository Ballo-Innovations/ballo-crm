import { NextResponse } from "next/server";

import { getEnv } from "@/lib/env";
import { organisationIdForSlug } from "@/lib/organisation";
import { BALLOADS_SIGNATURE_HEADER } from "@/modules/integrations/service";
import { prismaLogWriter } from "@/modules/integrations/log";
import { handleBalloAdsWebhook } from "@/modules/integrations/webhook";
import { prismaWebhookStore } from "@/modules/integrations/webhook-store";

export const dynamic = "force-dynamic";

function webhookSecret(): string | undefined {
  try {
    return getEnv().BALLOADS_WEBHOOK_SECRET;
  } catch {
    // A broken environment means no secret: every request is then rejected with 401.
    return undefined;
  }
}

/**
 * BalloAds delivery receipts and replies (E9-08). Public route (webhooks check their own HMAC,
 * `src/lib/auth-routes.ts`): the body must be signed with BALLOADS_WEBHOOK_SECRET.
 * The organisation is named in the address: `/api/v1/webhooks/balloads?org=<slug>` (ADR-005).
 * An unknown one is answered exactly like a bad signature.
 */
export async function POST(req: Request) {
  const rawBody = await req.text();
  const organisationId = await organisationIdForSlug(new URL(req.url).searchParams.get("org"));
  if (!organisationId) {
    return NextResponse.json(
      { error: { code: "UNAUTHENTICATED", message: "Invalid or missing signature." } },
      { status: 401 },
    );
  }
  const result = await handleBalloAdsWebhook(
    { rawBody, signature: req.headers.get(BALLOADS_SIGNATURE_HEADER) },
    {
      secret: webhookSecret(),
      store: prismaWebhookStore(organisationId),
      log: prismaLogWriter(organisationId),
    },
  );
  return NextResponse.json(result.body, { status: result.status });
}
