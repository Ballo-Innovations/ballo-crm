/**
 * Which routes need a session (E0-04). Pure and edge-safe: used by `src/middleware.ts`.
 * Public per docs/02-architecture/05-security-rbac-audit.md: signing links, the OpenAPI
 * document, webhooks (they check their own HMAC) and the health check, plus the landing page,
 * the login page and Auth.js's own endpoints.
 */

// "/enquiry" is the public website form (E9-09): an organisation's own with "?org=<slug>",
// BalloCRM's sales form without. It rate-limits and checks a honeypot itself. "/pricing" and "/signup" are
// the marketing site's way in (ADR-005); sign-up rate-limits itself. "/invite/<token>" is the link
// in an invitation email (E12-13): the token is the secret, and accepting rate-limits itself.
// "/t.js" and "/api/v1/track" are the website visitor script and where it posts (E17-06): the
// site key names the organisation, and the endpoint rate-limits itself.
// "/manifest.webmanifest" and "/offline" are the installed app's manifest and its offline screen
// (E21-19): the screen is the same for everyone and holds no data; what it shows comes from the
// copy kept on the device.
const PUBLIC_EXACT = new Set([
  "/",
  "/login",
  "/signup",
  "/pricing",
  "/enquiry",
  "/forgot-password",
  "/api/v1/health",
  "/api/v1/track",
  "/t.js",
  "/openapi.json",
  "/manifest.webmanifest",
  "/offline",
]);
// "/forgot-password" and "/reset-password/<token>" are the self-service reset; requests rate-limit.
// "/quote/<token>" is a quote's buyer page (E15-04): the token is the secret, as for signing.
// "/m/<code>" is a proof item a rep sent (E15-09): case studies and datasheets made to share.
// "/checkin/<token>" is an event's self check-in link and QR code (E21-13): the token is the secret.
// "/f/<org>/<slug>" is a public form or booking page (E21-12): the address names the organisation.
// "/portal/<token>" is a customer's own page (E21-17): the token is the secret, and it expires.
const PUBLIC_PREFIXES = [
  "/api/auth/",
  "/sign/",
  "/checkin/",
  "/f/",
  "/quote/",
  "/portal/",
  "/m/",
  "/reset-password/",
  "/invite/",
  "/api/v1/webhooks/",
];

export const LOGIN_PATH = "/login";
export const SIGNUP_PATH = "/signup";
export const HOME_PATH = "/dashboard";

export function isPublicPath(pathname: string): boolean {
  return (
    PUBLIC_EXACT.has(pathname) || PUBLIC_PREFIXES.some((prefix) => pathname.startsWith(prefix))
  );
}

export type RouteDecision =
  { kind: "next" } | { kind: "redirect"; to: string } | { kind: "unauthorized" };

/** The key from `Authorization: Bearer <key>`, or null (E8-03). Pure and edge-safe. */
export function bearerToken(header: string | null | undefined): string | null {
  const match = /^Bearer\s+(\S+)\s*$/i.exec(header ?? "");
  return match ? match[1]! : null;
}

/**
 * What to do with a request, given whether it carries a valid session. An `/api/v1` request with
 * a Bearer key goes on to its route, which checks the key and answers 401 itself (E8-03).
 */
export function guardRoute(
  pathname: string,
  search: string,
  signedIn: boolean,
  hasBearer = false,
): RouteDecision {
  if ((pathname === LOGIN_PATH || pathname === SIGNUP_PATH) && signedIn) {
    return { kind: "redirect", to: HOME_PATH };
  }
  if (signedIn || isPublicPath(pathname)) return { kind: "next" };
  if (hasBearer && pathname.startsWith("/api/v1/")) return { kind: "next" };
  if (pathname.startsWith("/api/")) return { kind: "unauthorized" };
  const callbackUrl = encodeURIComponent(`${pathname}${search}`);
  return { kind: "redirect", to: `${LOGIN_PATH}?callbackUrl=${callbackUrl}` };
}

/** Where to go after signing in: only a path inside this app, never another site or the login page. */
export function safeCallbackUrl(value: string | null | undefined): string {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) {
    return HOME_PATH;
  }
  if (value === LOGIN_PATH || value.startsWith(`${LOGIN_PATH}?`)) return HOME_PATH;
  return value;
}
