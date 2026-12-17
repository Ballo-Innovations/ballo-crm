// enquiry module - the token on a call request's confirmation. It lets the visitor add a note,
// change the number or cancel the call without signing in, and nothing else: it names one
// organisation, lead and task, expires, and is signed with the app's secret under a key of its
// own (HMAC-SHA256), so no table is needed and no other link's signature fits it.

import { createHmac, timingSafeEqual } from "node:crypto";

export type CallbackToken = {
  organisationId: string;
  /** The lead the call is on; null when the caller was already a contact (the task is on their account). */
  leadId: string | null;
  taskId: string;
  /** Unix seconds. */
  expires: number;
};

/** A confirmation works for a week, long after the call is due. */
export const CALLBACK_TOKEN_SECONDS = 7 * 24 * 60 * 60;

function mac(secret: string, data: string): string {
  return createHmac("sha256", `enquiry-callback:${secret}`).update(data, "utf8").digest("base64url");
}

export function signCallbackToken(token: CallbackToken, secret: string): string {
  const payload = Buffer.from(
    JSON.stringify({
      k: "callback",
      o: token.organisationId,
      l: token.leadId,
      t: token.taskId,
      e: token.expires,
    }),
    "utf8",
  ).toString("base64url");
  return `${payload}.${mac(secret, payload)}`;
}

/** The token, or null when it is forged, changed, expired or not a call request's. */
export function verifyCallbackToken(
  raw: string | null | undefined,
  secret: string,
  nowSeconds: number,
): CallbackToken | null {
  if (!raw) return null;
  const [payload, sig, extra] = raw.split(".");
  if (!payload || !sig || extra !== undefined) return null;
  const want = Buffer.from(mac(secret, payload));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    const v = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Record<
      string,
      unknown
    >;
    if (
      v.k !== "callback" ||
      typeof v.o !== "string" ||
      typeof v.t !== "string" ||
      (v.l !== null && typeof v.l !== "string") ||
      typeof v.e !== "number"
    ) {
      return null;
    }
    if (v.e < nowSeconds) return null;
    return { organisationId: v.o, leadId: v.l as string | null, taskId: v.t, expires: v.e };
  } catch {
    return null;
  }
}
