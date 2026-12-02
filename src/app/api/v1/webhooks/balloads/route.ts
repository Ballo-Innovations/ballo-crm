import { NextResponse } from "next/server";

import { organisationIdForSlug } from "@/lib/organisation";
import { BALLOADS_SIGNATURE_HEADER, parseBalloAdsWebhook } from "@/modules/integrations/service";
import { prismaLogWriter } from "@/modules/integrations/log";
import { handleBalloAdsWebhook } from "@/modules/integrations/webhook";
import { organisationIdForMessage, prismaWebhookStore } from "@/modules/integrations/webhook-store";
import { acceptedWebhookSecrets } from "@/modules/integrations/webhook-secrets/queries";

export const dynamic = "force-dynamic";

/**
 * BalloAds delivery receipts and replies (E9-08). Public route (webhooks check their own HMAC,
 * `src/lib/auth-routes.ts`): the body must be signed with the organisation's own secret from
 * Settings (E12-19), or with BALLOADS_WEBHOOK_SECRET while it has none.
 *
 * Which organisation (ADR-005): `?org=<slug>` in the address when there is one. Without it, a
 * delivery receipt goes to the organisation that sent the message it names, and must then be
 * signed with that organisation's secret; a reply has no such anchor and needs the slug. The
 * secret depends on the organisation, so it is found first; nothing is written before the
 * signature checks out, and no organisation is answered exactly like a bad signature. A
 * suspended organisation is answered the same way by either route, and one that is read-only
 * after its trial gets 403; neither stores anything (`handleBalloAdsWebhook`, E12-11 and E12-14).
 */
export async function POST(req: Request) {
  const rawBody = await req.text();
  const signature = req.headers.get(BALLOADS_SIGNATURE_HEADER);
  const slug = new URL(req.url).searchParams.get("org");
  const organisationId = slug
    ? await organisationIdForSlug(slug)
    : await organisationOfReceipt(rawBody);
  if (!organisationId) {
    return NextResponse.json(
      { error: { code: "UNAUTHENTICATED", message: "Invalid or missing signature." } },
      { status: 401 },
    );
  }
  const result = await handleBalloAdsWebhook(
    { rawBody, signature },
    {
      // Only this organisation's secrets: one organisation's secret never verifies another's call.
      secret: await acceptedWebhookSecrets(organisationId, "BALLOADS"),
      store: prismaWebhookStore(organisationId),
      log: prismaLogWriter(organisationId),
    },
  );
  return NextResponse.json(result.body, { status: result.status });
}

/** The organisation that sent the message a slug-less delivery receipt names (still unverified). */
async function organisationOfReceipt(rawBody: string): Promise<string | null> {
  const event = parseBalloAdsWebhook(rawBody);
  return event?.type === "delivery" ? organisationIdForMessage(event.messageId) : null;
}
