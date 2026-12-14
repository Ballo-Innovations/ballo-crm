import { describe, expect, it } from "vitest";

import {
  ALERT_EVERY_MS,
  SESSION_GAP_MS,
  VISIT_RETENTION_DAYS,
  cleanPath,
  cleanPattern,
  isHighIntent,
  isVisitorKey,
  pageViewSchema,
  referrerHost,
  sessionsOf,
  shouldAlert,
  snippetFor,
  trackerScript,
  visitCutoff,
} from "./service";

// E17-06: what a page view may carry, how views become visits, when an owner is told, and the
// script. From the ticket: paths only, high-intent pages are settable, the alert is for a known
// person's return, Do Not Track is honoured, and the consent banner is optional.

const at = (iso: string) => new Date(iso);
const VISITOR = "a".repeat(32);

describe("cleanPath", () => {
  it("keeps the path and drops the query string and fragment", () => {
    expect(cleanPath("/pricing?email=someone@example.com#plans")).toBe("/pricing");
  });
  it("takes the path out of a full address", () => {
    expect(cleanPath("https://example.com/products/fibre/?q=1")).toBe("/products/fibre");
  });
  it("treats a trailing slash as the same page and keeps the home page", () => {
    expect(cleanPath("/contact/")).toBe("/contact");
    expect(cleanPath("/")).toBe("/");
  });
  it("refuses what is not a path", () => {
    expect(cleanPath("")).toBeNull();
    expect(cleanPath("pricing")).toBeNull();
    expect(cleanPath("http://")).toBeNull();
  });
  it("cuts a very long path", () => {
    expect(cleanPath(`/${"x".repeat(500)}`)).toHaveLength(200);
  });
});

describe("referrerHost", () => {
  it("keeps only the host of another site", () => {
    expect(referrerHost("https://www.search.example/results?q=fibre", "shop.example")).toBe(
      "search.example",
    );
  });
  it("is null for the site's own pages, nothing, and rubbish", () => {
    expect(referrerHost("https://www.shop.example/a", "shop.example")).toBeNull();
    expect(referrerHost(undefined, "shop.example")).toBeNull();
    expect(referrerHost("not a url", null)).toBeNull();
  });
});

describe("pageViewSchema and isVisitorKey", () => {
  it("accepts a page view from the script", () => {
    expect(pageViewSchema.safeParse({ k: "bs_12345678", v: VISITOR, p: "/pricing" }).success).toBe(
      true,
    );
  });
  it("refuses a short key, a bad visitor id and a missing page", () => {
    expect(pageViewSchema.safeParse({ k: "x", v: VISITOR, p: "/" }).success).toBe(false);
    expect(pageViewSchema.safeParse({ k: "bs_12345678", v: "short", p: "/" }).success).toBe(false);
    expect(pageViewSchema.safeParse({ k: "bs_12345678", v: VISITOR }).success).toBe(false);
  });
  it("knows a visitor id from anything else", () => {
    expect(isVisitorKey(VISITOR)).toBe(true);
    expect(isVisitorKey("has spaces in it and more")).toBe(false);
    expect(isVisitorKey(null)).toBe(false);
  });
});

describe("high-intent pages", () => {
  it("cleans a pattern to a lower-case path", () => {
    expect(cleanPattern("Pricing/")).toBe("/pricing");
    expect(cleanPattern("/products/*")).toBe("/products");
    expect(cleanPattern("/")).toBeNull();
    expect(cleanPattern("  ")).toBeNull();
  });
  it("matches the page and everything under it, not a look-alike", () => {
    expect(isHighIntent("/pricing", ["/pricing"])).toBe(true);
    expect(isHighIntent("/Pricing/enterprise", ["/pricing"])).toBe(true);
    expect(isHighIntent("/pricing-history", ["/pricing"])).toBe(false);
    expect(isHighIntent("/about", ["/pricing", "/contact"])).toBe(false);
    expect(isHighIntent("/pricing", [])).toBe(false);
  });
});

describe("sessionsOf", () => {
  const view = (iso: string, path: string, highIntent = false) => ({
    path,
    title: null,
    at: at(iso),
    highIntent,
  });
  it("groups views into visits, newest visit first, pages in the order opened", () => {
    const sessions = sessionsOf([
      view("2026-12-10T09:20:00Z", "/pricing", true),
      view("2026-12-10T09:00:00Z", "/"),
      view("2026-12-12T14:00:00Z", "/contact"),
    ]);
    expect(sessions).toHaveLength(2);
    expect(sessions[0]!.views.map((v) => v.path)).toEqual(["/contact"]);
    expect(sessions[1]!.views.map((v) => v.path)).toEqual(["/", "/pricing"]);
    expect(sessions[1]!.highIntent).toBe(true);
    expect(sessions[0]!.highIntent).toBe(false);
    expect(sessions[1]!.startedAt).toEqual(at("2026-12-10T09:00:00Z"));
    expect(sessions[1]!.endedAt).toEqual(at("2026-12-10T09:20:00Z"));
  });
  it("starts a new visit only past the gap", () => {
    const start = at("2026-12-10T09:00:00Z").getTime();
    const two = (gap: number) =>
      sessionsOf([
        { path: "/", title: null, at: new Date(start), highIntent: false },
        { path: "/a", title: null, at: new Date(start + gap), highIntent: false },
      ]).length;
    expect(two(SESSION_GAP_MS)).toBe(1);
    expect(two(SESSION_GAP_MS + 1)).toBe(2);
  });
  it("is empty for no views", () => {
    expect(sessionsOf([])).toEqual([]);
  });
});

describe("shouldAlert", () => {
  const now = at("2026-12-14T10:00:00Z");
  const base = {
    known: true,
    highIntent: true,
    previousSeenAt: at("2026-12-13T10:00:00Z"),
    lastAlertAt: null,
    now,
  };
  it("tells the owner when a known person comes back to a high-intent page", () => {
    expect(shouldAlert(base)).toBe(true);
  });
  it("says nothing for an anonymous visitor, an ordinary page or a first visit", () => {
    expect(shouldAlert({ ...base, known: false })).toBe(false);
    expect(shouldAlert({ ...base, highIntent: false })).toBe(false);
    expect(shouldAlert({ ...base, previousSeenAt: null })).toBe(false);
  });
  it("says nothing inside the same visit", () => {
    expect(shouldAlert({ ...base, previousSeenAt: new Date(now.getTime() - 60_000) })).toBe(false);
  });
  it("alerts once a day at most", () => {
    expect(shouldAlert({ ...base, lastAlertAt: new Date(now.getTime() - 3_600_000) })).toBe(false);
    expect(shouldAlert({ ...base, lastAlertAt: new Date(now.getTime() - ALERT_EVERY_MS) })).toBe(
      true,
    );
  });
});

describe("retention", () => {
  it("cuts off at the retention period", () => {
    const now = at("2026-12-14T00:00:00Z");
    expect(now.getTime() - visitCutoff(now).getTime()).toBe(VISIT_RETENTION_DAYS * 86_400_000);
  });
});

describe("the script", () => {
  it("is one script tag with the site key", () => {
    expect(snippetFor("https://crm.test/", "bs_abc")).toBe(
      '<script async src="https://crm.test/t.js?k=bs_abc"></script>',
    );
  });
  it("posts to the track endpoint and honours Do Not Track", () => {
    const js = trackerScript({
      baseUrl: "https://crm.test/",
      siteKey: "bs_abc",
      consentBanner: false,
    });
    expect(js).toContain('"u":"https://crm.test/api/v1/track"');
    expect(js).toContain('"k":"bs_abc"');
    expect(js).toContain('"c":false');
    expect(js).toContain("doNotTrack");
    expect(js).toContain("globalPrivacyControl");
    // The page's path only: the query string is never sent.
    expect(js).toContain("location.pathname");
    expect(js).not.toContain("location.href");
  });
  it("carries the consent banner setting", () => {
    const js = trackerScript({
      baseUrl: "https://crm.test",
      siteKey: "bs_abc",
      consentBanner: true,
    });
    expect(js).toContain('"c":true');
    expect(js).toContain("No thanks");
  });
});
