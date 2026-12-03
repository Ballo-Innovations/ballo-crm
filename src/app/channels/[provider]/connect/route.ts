import { NextResponse } from "next/server";

import { getSessionUser } from "@/lib/auth";
import { channelSettingsUrl, startChannelConnect } from "@/modules/leadgen/channels/store";
import {
  isOAuthProvider,
  OAUTH_NONCE_COOKIE,
  OAUTH_STATE_TTL_SECONDS,
} from "@/modules/leadgen/channels/service";

export const dynamic = "force-dynamic";

/**
 * Connect a channel (E13-05): an admin's browser is sent to the provider to grant access, with
 * a signed state; the nonce stays in a short-lived cookie so the callback must return to the
 * same browser. Any refusal comes back to Settings, Integrations with the reason.
 */
export async function GET(req: Request, { params }: { params: Promise<{ provider: string }> }) {
  const { provider } = await params;
  const settings = channelSettingsUrl(new URL(req.url).origin);
  const user = await getSessionUser();
  if (!user) return NextResponse.redirect(new URL("/login", settings));
  if (!isOAuthProvider(provider)) return back(settings, "That channel can't be connected.");
  try {
    const { url, nonce } = startChannelConnect(user, provider);
    const res = NextResponse.redirect(url);
    res.cookies.set(OAUTH_NONCE_COOKIE, nonce, {
      httpOnly: true,
      sameSite: "lax",
      secure: settings.protocol === "https:",
      path: "/channels",
      maxAge: OAUTH_STATE_TTL_SECONDS,
    });
    return res;
  } catch (err) {
    return back(settings, err instanceof Error ? err.message : "That channel can't be connected.");
  }
}

function back(settings: URL, message: string) {
  settings.searchParams.set("channelError", message.slice(0, 200));
  return NextResponse.redirect(settings);
}
