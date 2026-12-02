import { NextResponse } from "next/server";

import { getEnv } from "@/lib/env";
import { organisationIdForSlug } from "@/lib/organisation";
import {
  BALLOADS_SIGNATURE_HEADER,
  parseBalloAdsWebhook,
  verifyWebhookSignature,
} from "@/modules/integrations/service";
import { prismaLogWriter } from "@/modules/integrations/log";
import { handleBalloAdsWebhook } from "@/modules/integrations/webhook";
import { organisationIdForMessage, prismaWebhookStore } from "@/modules/integrations/webhook-store";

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
 *
 * Which organisation (ADR-005): `?org=<slug>` in the address when there is one. Without it, a
 * signed delivery receipt goes to the organisation that sent the message it is about; a reply
 * has no such anchor and needs the slug. No organisation is answered exactly like a bad
 * signature, and the signature is checked before anything is looked up. A suspended
 * organisation is answered the same way by either route, and one that is read-only after its
 * trial gets 403; neither stores anything (`handleBalloAdsWebhook`, E12-11 and E12-14).
 */
export async function POST(req: Request) {
  const rawBody = await req.text();
  const signature = req.headers.get(BALLOADS_SIGNATURE_HEADER);
  const secret = webhookSecret();
  const slug = new URL(req.url).searchParams.get("org");
  const organisationId = slug
    ? await organisationIdForSlug(slug)
    : await organisationOfReceipt(rawBody, signature, secret);
  if (!organisationId) {
    return NextResponse.json(
      { error: { code: "UNAUTHENTICATED", message: "Invalid or missing signature." } },
      { status: 401 },
    );
  }
  const result = await handleBalloAdsWebhook(
    { rawBody, signature },
    { secret, store: prismaWebhookStore(organisationId), log: prismaLogWriter(organisationId) },
  );
  return NextResponse.json(result.body, { status: result.status });
}

async function organisationOfReceipt(
  rawBody: string,
  signature: string | null,
  secret: string | undefined,
): Promise<string | null> {
  if (!verifyWebhookSignature(rawBody, signature, secret)) return null;
  const event = parseBalloAdsWebhook(rawBody);
  return event?.type === "delivery" ? organisationIdForMessage(event.messageId) : null;
}
