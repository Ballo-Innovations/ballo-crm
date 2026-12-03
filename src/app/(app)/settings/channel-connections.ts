// Settings, Lead sources (E13-09): Connect and Disconnect for a channel account. The routes are
// E13-05's (the OAuth Connect flow and the disconnect that revokes the tokens). Until they are
// deployed a call finds no route, and the page says the connection is coming soon instead of
// failing. Never sends or reads a token.

import type { ChannelProvider } from "@prisma/client";

export type ConnectionCall =
  | { ok: true; redirectUrl: string | null }
  | { ok: false; comingSoon: true }
  | { ok: false; comingSoon: false; message: string };

const BASE = "/api/v1/admin/channel-connections";

/**
 * An answer from our API is JSON (`{ data }` or `{ error }`); a route that does not exist yet
 * answers with the app's HTML not-found page. Only the second is "coming soon".
 */
async function call(url: string, method: "POST" | "DELETE"): Promise<ConnectionCall> {
  let res: Response;
  try {
    res = await fetch(url, { method, headers: { accept: "application/json" } });
  } catch {
    return { ok: false, comingSoon: false, message: "No connection. Try again in a moment." };
  }
  const isJson = (res.headers.get("content-type") ?? "").includes("application/json");
  if (!isJson) {
    if (res.status === 404 || res.status === 405) return { ok: false, comingSoon: true };
    return { ok: false, comingSoon: false, message: "Something went wrong. Try again." };
  }
  const body = (await res.json().catch(() => null)) as {
    data?: { redirectUrl?: string | null; url?: string | null };
    error?: { message?: string };
  } | null;
  if (!res.ok) {
    return {
      ok: false,
      comingSoon: false,
      message: body?.error?.message ?? "Something went wrong. Try again.",
    };
  }
  return { ok: true, redirectUrl: body?.data?.redirectUrl ?? body?.data?.url ?? null };
}

/** Starts connecting an account of this provider; the answer may send the admin to sign in there. */
export function connectChannel(provider: ChannelProvider): Promise<ConnectionCall> {
  return call(`${BASE}/${provider.toLowerCase()}/connect`, "POST");
}

/** Disconnects one connected account: its tokens are revoked and deleted, its sources stop. */
export function disconnectChannel(connectionId: string): Promise<ConnectionCall> {
  return call(`${BASE}/${encodeURIComponent(connectionId)}`, "DELETE");
}
