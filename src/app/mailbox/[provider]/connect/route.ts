import { NextResponse } from "next/server";

import { getSessionUser } from "@/lib/auth";
import { mailboxConfig, startMailboxConnect } from "@/modules/mailsync/mutations";
import { NONCE_COOKIE, STATE_TTL_SECONDS, isMailboxProvider } from "@/modules/mailsync/service";

export const dynamic = "force-dynamic";

/** Where the mailbox dialog lives, on the app's public address (behind the proxy). */
function home(req: Request): URL {
  let base = new URL(req.url).origin;
  try {
    base = mailboxConfig().appUrl;
  } catch {
    // keep the request's own origin
  }
  return new URL("/engagement", base);
}

/**
 * Connect a mailbox (E17-05): the user's browser goes to the provider to grant access, with a
 * signed state; the nonce stays in a short-lived cookie so the callback must return to the
 * same browser. A refusal comes back to the mailbox dialog with the reason.
 */
export async function GET(req: Request, { params }: { params: Promise<{ provider: string }> }) {
  const { provider } = await params;
  const back = home(req);
  const user = await getSessionUser();
  if (!user) return NextResponse.redirect(new URL("/login", back));
  const refuse = (message: string) => {
    back.searchParams.set("mailboxError", message.slice(0, 200));
    return NextResponse.redirect(back);
  };
  if (!isMailboxProvider(provider)) return refuse("That mailbox can't be connected.");
  try {
    const { url, nonce } = startMailboxConnect(user, provider);
    const res = NextResponse.redirect(url);
    res.cookies.set(NONCE_COOKIE, nonce, {
      httpOnly: true,
      sameSite: "lax",
      secure: back.protocol === "https:",
      path: "/mailbox",
      maxAge: STATE_TTL_SECONDS,
    });
    return res;
  } catch (err) {
    return refuse(err instanceof Error ? err.message : "That mailbox can't be connected.");
  }
}
