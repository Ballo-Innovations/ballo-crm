import { NextResponse } from "next/server";

import { organisationIdForSlug } from "@/lib/organisation";
import {
  BALLO_EVENT_HEADER,
  BALLO_SIGNATURE_HEADER,
  BALLOADS_SIGNATURE_HEADER,
  isBalloPing,
  parseBalloAdsWebhook,
  verifyWebhookSignature,
} from "@/modules/integrations/service";
import { getWebhookEnv } from "@/lib/env";
import { prismaLogWriter } from "@/modules/integrations/log";
import { handleBalloAdsWebhook } from "@/modules/integrations/webhook";
import { organisationIdForMessage, prismaWebhookStore } from "@/modules/integrations/webhook-store";
import { acceptedWebhookSecrets } from "@/modules/integrations/webhook-secrets/queries";
import { runWhatsAppBot } from "@/modules/whatsapp/bot-store";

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
  // The Developer Portal signs with X-Ballo-Signature and names the event in X-Ballo-Event; the
  // older assumed format (and mock-integrations) uses X-Balloads-Signature with the event in the body.
  const signature =
    req.headers.get(BALLO_SIGNATURE_HEADER) ?? req.headers.get(BALLOADS_SIGNATURE_HEADER);
  const eventHeader = req.headers.get(BALLO_EVENT_HEADER);
  const slug = new URL(req.url).searchParams.get("org");
  // A Developer Portal "Send test" names no message, so no organisation: check it against the
  // environment's secret (the one set when the endpoint was registered) and store nothing.
  if (!slug && isBalloPing(rawBody, eventHeader)) {
    const ok = verifyWebhookSignature(rawBody, signature, getWebhookEnv().BALLOADS_WEBHOOK_SECRET);
    return ok
      ? NextResponse.json({ data: { pong: true } })
      : NextResponse.json(
          { error: { code: "UNAUTHENTICATED", message: "Invalid or missing signature." } },
          { status: 401 },
        );
  }
  const organisationId = slug
    ? await organisationIdForSlug(slug)
    : await organisationOfReceipt(rawBody, eventHeader);
  if (!organisationId) {
    return NextResponse.json(
      { error: { code: "UNAUTHENTICATED", message: "Invalid or missing signature." } },
      { status: 401 },
    );
  }
  const result = await handleBalloAdsWebhook(
    { rawBody, signature, event: eventHeader },
    {
      // Only this organisation's secrets: one organisation's secret never verifies another's call.
      secret: await acceptedWebhookSecrets(organisationId, "BALLOADS"),
      store: prismaWebhookStore(organisationId),
      log: prismaLogWriter(organisationId),
    },
  );
  // A new WhatsApp reply (not a redelivery) gets the auto-reply bot's answer, if it is on.
  const event = result.status === 200 ? parseBalloAdsWebhook(rawBody, eventHeader) : null;
  const outcome = (result.body as { data?: { duplicate?: boolean } } | null)?.data;
  if (event?.type === "reply" && event.channel === "whatsapp" && outcome?.duplicate !== true) {
    await runWhatsAppBot(organisationId, {
      from: event.from,
      body: event.body,
      at: event.at ? new Date(event.at) : new Date(),
    });
  }
  return NextResponse.json(result.body, { status: result.status });
}

/** The organisation that sent the message a slug-less delivery receipt names (still unverified). */
async function organisationOfReceipt(
  rawBody: string,
  eventHeader: string | null,
): Promise<string | null> {
  const event = parseBalloAdsWebhook(rawBody, eventHeader);
  return event?.type === "delivery" ? organisationIdForMessage(event.messageId) : null;
}
