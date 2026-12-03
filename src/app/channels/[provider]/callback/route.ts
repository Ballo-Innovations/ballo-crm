import { cookies } from "next/headers";
import { NextResponse } from "next/server";

import { getSessionUser } from "@/lib/auth";
import { isOAuthProvider, OAUTH_NONCE_COOKIE } from "@/modules/leadgen/channels/service";
import { channelSettingsUrl, completeChannelConnect } from "@/modules/leadgen/channels/store";

export const dynamic = "force-dynamic";

/**
 * The provider's OAuth callback (E13-05): checks the state against the admin and the browser,
 * stores each granted account's token (sealed) in ChannelConnection, and goes back to Settings,
 * Integrations with what happened.
 */
export async function GET(req: Request, { params }: { params: Promise<{ provider: string }> }) {
  const { provider } = await params;
  const settings = channelSettingsUrl(new URL(req.url).origin);
  const user = await getSessionUser();
  if (!user) return NextResponse.redirect(new URL("/login", settings));
  const query = new URL(req.url).searchParams;
  const jar = await cookies();
  const nonce = jar.get(OAUTH_NONCE_COOKIE)?.value ?? null;
  const done = (key: string, value: string) => {
    settings.searchParams.set(key, value.slice(0, 200));
    const res = NextResponse.redirect(settings);
    res.cookies.delete({ name: OAUTH_NONCE_COOKIE, path: "/channels" });
    return res;
  };
  if (!isOAuthProvider(provider)) return done("channelError", "That channel can't be connected.");
  if (query.get("error")) {
    return done("channelError", query.get("error_description") ?? "Access was not granted.");
  }
  try {
    const out = await completeChannelConnect(user, {
      provider,
      code: query.get("code") ?? query.get("auth_code"),
      state: query.get("state"),
      nonce,
    });
    if (!out.connected) {
      return done(
        "channelError",
        out.taken
          ? "Those accounts are already connected to another organisation."
          : "No accounts were granted. Try again and pick at least one.",
      );
    }
    return done("channelConnected", String(out.connected));
  } catch (err) {
    return done("channelError", err instanceof Error ? err.message : "The connection failed.");
  }
}
