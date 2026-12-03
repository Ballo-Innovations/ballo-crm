import { NextResponse } from "next/server";

import { getEnv } from "@/lib/env";
import { handleLipilaCallback } from "@/modules/billing/webhook";
import { LIPILA_WEBHOOK_HEADERS } from "@/modules/integrations/adapters/lipila/webhook";

export const dynamic = "force-dynamic";

function webhookSecret(): string | undefined {
  try {
    return getEnv().LIPILA_WEBHOOK_SECRET;
  } catch {
    return undefined;
  }
}

/**
 * Lipila payment callbacks (E12-10). Public route (webhooks check their own signature,
 * `src/lib/auth-routes.ts`); `?org=<slug>` names the organisation (ADR-005). The body only names
 * the payment: its outcome is always asked of Lipila before anything is marked paid
 * (`src/modules/billing/webhook.ts`).
 */
export async function POST(req: Request) {
  const rawBody = await req.text();
  const result = await handleLipilaCallback(
    {
      rawBody,
      headers: {
        id: req.headers.get(LIPILA_WEBHOOK_HEADERS.id),
        timestamp: req.headers.get(LIPILA_WEBHOOK_HEADERS.timestamp),
        signature: req.headers.get(LIPILA_WEBHOOK_HEADERS.signature),
      },
      slug: new URL(req.url).searchParams.get("org"),
    },
    { secret: webhookSecret() },
  );
  return NextResponse.json(result.body, { status: result.status });
}
