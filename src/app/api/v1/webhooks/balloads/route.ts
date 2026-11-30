import { NextResponse } from "next/server";

import { getEnv } from "@/lib/env";
import { BALLOADS_SIGNATURE_HEADER } from "@/modules/integrations/service";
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
 */
export async function POST(req: Request) {
  const rawBody = await req.text();
  const result = await handleBalloAdsWebhook(
    { rawBody, signature: req.headers.get(BALLOADS_SIGNATURE_HEADER) },
    { secret: webhookSecret(), store: prismaWebhookStore },
  );
  return NextResponse.json(result.body, { status: result.status });
}
