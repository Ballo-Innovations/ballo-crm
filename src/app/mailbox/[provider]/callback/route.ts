import { cookies } from "next/headers";
import { NextResponse } from "next/server";

import { getSessionUser } from "@/lib/auth";
import { completeMailboxConnect, mailboxConfig } from "@/modules/mailsync/mutations";
import { NONCE_COOKIE, isMailboxProvider } from "@/modules/mailsync/service";

export const dynamic = "force-dynamic";

/**
 * The provider's callback (E17-05): checks the state against the user and the browser, stores
 * the sealed tokens, reads the mailbox once and goes back to the mailbox dialog.
 */
export async function GET(req: Request, { params }: { params: Promise<{ provider: string }> }) {
  const { provider } = await params;
  let base = new URL(req.url).origin;
  try {
    base = mailboxConfig().appUrl;
  } catch {
    // keep the request's own origin
  }
  const back = new URL("/engagement", base);
  const user = await getSessionUser();
  if (!user) return NextResponse.redirect(new URL("/login", back));
  const query = new URL(req.url).searchParams;
  const nonce = (await cookies()).get(NONCE_COOKIE)?.value ?? null;
  const done = (key: string, value: string) => {
    back.searchParams.set(key, value.slice(0, 200));
    const res = NextResponse.redirect(back);
    res.cookies.delete({ name: NONCE_COOKIE, path: "/mailbox" });
    return res;
  };
  if (!isMailboxProvider(provider)) return done("mailboxError", "That mailbox can't be connected.");
  if (query.get("error")) return done("mailboxError", "Access was not granted.");
  try {
    const out = await completeMailboxConnect(user, {
      provider,
      code: query.get("code"),
      state: query.get("state"),
      nonce,
    });
    return done("mailboxConnected", out.address);
  } catch (err) {
    return done("mailboxError", err instanceof Error ? err.message : "The connection failed.");
  }
}
