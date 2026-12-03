import { NextResponse } from "next/server";

import { requireApiUser } from "@/lib/api-auth";
import { AppError } from "@/lib/errors";
import { errorResponse } from "@/lib/validation";
import { oauthProviderOf } from "@/modules/leadgen/channels/providers";
import {
  isOAuthProvider,
  OAUTH_NONCE_COOKIE,
  OAUTH_STATE_TTL_SECONDS,
} from "@/modules/leadgen/channels/service";
import { startChannelConnect } from "@/modules/leadgen/channels/store";
import type { OAuthProvider } from "@/modules/leadgen/webhooks/types";

export const dynamic = "force-dynamic";

/** `meta`, `linkedin`, `tiktok`, or an account kind (`facebook`, `whatsapp`...) of one of them. */
function appOf(ref: string): OAuthProvider | null {
  const lower = ref.toLowerCase();
  if (isOAuthProvider(lower)) return lower;
  const upper = lower.toUpperCase();
  return /^[A-Z_]+$/.test(upper)
    ? oauthProviderOf(upper as Parameters<typeof oauthProviderOf>[0])
    : null;
}

/**
 * POST /api/v1/admin/channel-connections/{provider}/connect (E13-05): starts the OAuth Connect
 * flow for the admin's organisation. Answers `{data: {redirectUrl}}`, the provider's consent
 * page (in mock mode, straight back to the callback); the browser keeps a short-lived nonce
 * cookie so the callback must come back to it. ADMIN only.
 */
export async function POST(req: Request, { params }: { params: Promise<{ ref: string }> }) {
  try {
    const user = await requireApiUser(req);
    const app = appOf((await params).ref);
    if (!app) throw new AppError("NOT_FOUND", "That channel can't be connected.");
    const { url, nonce } = startChannelConnect(user, app);
    const res = NextResponse.json({ data: { redirectUrl: url } });
    res.cookies.set(OAUTH_NONCE_COOKIE, nonce, {
      httpOnly: true,
      sameSite: "lax",
      secure: (req.headers.get("x-forwarded-proto") ?? new URL(req.url).protocol).startsWith(
        "https",
      ),
      path: "/channels",
      maxAge: OAUTH_STATE_TTL_SECONDS,
    });
    return res;
  } catch (err) {
    const { status, body } = errorResponse(err);
    return NextResponse.json(body, { status });
  }
}
