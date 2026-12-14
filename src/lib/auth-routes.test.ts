import { describe, expect, it } from "vitest";

import { guardRoute, isPublicPath, safeCallbackUrl } from "./auth-routes";

// E0-04: protected routes redirect to the login page.
// Public routes per docs/02-architecture/05-security-rbac-audit.md: everything is behind auth
// except signing links, the OpenAPI document, webhooks and the health check, plus the landing
// page and the login page itself.

describe("isPublicPath", () => {
  it.each([
    "/",
    "/login",
    "/api/auth/session",
    "/api/auth/callback/credentials",
    "/api/v1/health",
    "/sign/abc123",
    "/checkin/abc123",
    "/f/kabwe-stars/trial-day",
    "/quote/abc123",
    "/quote/abc123/pdf",
    "/portal/abc123",
    "/portal/abc123/invoice/inv_1/pdf",
    "/m/abc123XYZ0",
    "/openapi.json",
    "/api/v1/webhooks/email/inbound",
    "/api/v1/webhooks/balloads",
    "/forgot-password",
    "/reset-password/abc123",
  ])("%s is public", (path) => {
    expect(isPublicPath(path)).toBe(true);
  });

  it.each([
    "/dashboard",
    "/pipeline",
    "/accounts",
    "/settings",
    "/kit",
    "/api/v1/accounts",
    "/loginx",
    "/signature",
    "/quotes/abc123/pdf",
    "/materials",
    "/materials/upload",
    "/api/v1/healthz",
  ])("%s is protected", (path) => {
    expect(isPublicPath(path)).toBe(false);
  });
});

describe("guardRoute", () => {
  it("lets anyone through to a public page", () => {
    expect(guardRoute("/", "", false)).toEqual({ kind: "next" });
    expect(guardRoute("/api/v1/health", "", false)).toEqual({ kind: "next" });
  });

  it("lets a signed-in user through to a protected page", () => {
    expect(guardRoute("/pipeline", "", true)).toEqual({ kind: "next" });
  });

  it("sends a signed-out user to the login page and remembers where they were going", () => {
    expect(guardRoute("/accounts", "?open=acc_1", false)).toEqual({
      kind: "redirect",
      to: "/login?callbackUrl=%2Faccounts%3Fopen%3Dacc_1",
    });
  });

  it("answers 401 for a signed-out API call instead of redirecting", () => {
    expect(guardRoute("/api/v1/accounts", "", false)).toEqual({ kind: "unauthorized" });
  });

  it("sends a signed-in user away from the login page to the dashboard", () => {
    expect(guardRoute("/login", "", true)).toEqual({ kind: "redirect", to: "/dashboard" });
  });
});

describe("safeCallbackUrl", () => {
  it("keeps a path inside the app", () => {
    expect(safeCallbackUrl("/accounts?open=acc_1")).toBe("/accounts?open=acc_1");
  });

  it.each([
    null,
    undefined,
    "",
    "https://evil.example/phish",
    "//evil.example",
    "/\\evil.example",
    "dashboard",
  ])("falls back to the dashboard for %s", (value) => {
    expect(safeCallbackUrl(value)).toBe("/dashboard");
  });

  it("never sends the user back to the login page", () => {
    expect(safeCallbackUrl("/login")).toBe("/dashboard");
  });
});

// E8-03: an API request with a Bearer key goes on to the route, which checks the key.
describe("guardRoute with an API key", () => {
  it("lets /api/v1 requests with a Bearer key through without a session", () => {
    expect(guardRoute("/api/v1/accounts", "", false, true)).toEqual({ kind: "next" });
  });
  it("still sends a page request with only a Bearer key to the login page", () => {
    expect(guardRoute("/accounts", "", false, true).kind).toBe("redirect");
  });
});

// E9-09: the website form is public; the leads API and the leads screen are not.
describe("lead intake routes", () => {
  it("serves the website form without a session", () => {
    expect(isPublicPath("/enquiry")).toBe(true);
    expect(guardRoute("/enquiry", "", false)).toEqual({ kind: "next" });
  });

  it("keeps the leads API and screen behind sign-in or an API key", () => {
    expect(isPublicPath("/api/v1/leads/intake")).toBe(false);
    expect(guardRoute("/api/v1/leads/intake", "", false)).toEqual({ kind: "unauthorized" });
    expect(guardRoute("/api/v1/leads/intake", "", false, true)).toEqual({ kind: "next" });
    expect(guardRoute("/enquiry/admin", "", false).kind).toBe("redirect");
    expect(isPublicPath("/leads")).toBe(false);
  });
});

// ADR-005: the marketing site's way in is public; a signed-in person has no use for sign-up.
describe("sign-up and pricing", () => {
  it.each(["/signup", "/pricing"])("%s is public", (path) => {
    expect(isPublicPath(path)).toBe(true);
    expect(guardRoute(path, "", false)).toEqual({ kind: "next" });
  });

  it("sends a signed-in person from sign-up to the app", () => {
    expect(guardRoute("/signup", "", true)).toEqual({ kind: "redirect", to: "/dashboard" });
  });

  it("keeps onboarding behind sign-in", () => {
    expect(guardRoute("/onboarding", "", false).kind).toBe("redirect");
  });
});

// E12-13: the link in an invitation email opens without a session; the token is the secret.
describe("invitation links", () => {
  it("opens an invitation with or without a session", () => {
    expect(isPublicPath("/invite/abc123")).toBe(true);
    expect(guardRoute("/invite/abc123", "", false)).toEqual({ kind: "next" });
    expect(guardRoute("/invite/abc123", "", true)).toEqual({ kind: "next" });
  });

  it("keeps everything else under a similar name behind sign-in", () => {
    expect(isPublicPath("/invite")).toBe(false);
    expect(isPublicPath("/invites")).toBe(false);
    expect(isPublicPath("/api/v1/invite/abc")).toBe(false);
  });

  it("comes back to the invitation after signing in", () => {
    expect(safeCallbackUrl("/invite/abc123")).toBe("/invite/abc123");
  });
});
