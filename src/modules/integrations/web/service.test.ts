import { describe, expect, it } from "vitest";

import {
  BLOCKED_HOSTS,
  checkFetchUrl,
  contentHash,
  createDailyQuota,
  createHostThrottle,
  dedupeResults,
  extractTitle,
  htmlToText,
  isBlockedHost,
  isPrivateAddress,
  parseRobots,
  robotsAllows,
  searchCacheKey,
} from "./service";

// E13-07: the pure rules behind fetchPage and searchWeb.

describe("robots.txt", () => {
  const robots = parseRobots(
    [
      "# comment",
      "User-agent: OtherBot",
      "Disallow: /",
      "",
      "User-agent: *",
      "Disallow: /private",
      "Allow: /private/public-notices",
      "Disallow: /*.pdf$",
      "Disallow:",
    ].join("\n"),
  );

  it("uses the * group when no group names our client", () => {
    expect(robotsAllows(robots, "BalloCRMBot", "/about")).toBe(true);
    expect(robotsAllows(robots, "BalloCRMBot", "/private/staff")).toBe(false);
  });

  it("lets the longest matching rule win, so a narrower Allow beats a Disallow", () => {
    expect(robotsAllows(robots, "BalloCRMBot", "/private/public-notices/2026")).toBe(true);
  });

  it("supports * and $ in paths", () => {
    expect(robotsAllows(robots, "BalloCRMBot", "/tenders/notice.pdf")).toBe(false);
    expect(robotsAllows(robots, "BalloCRMBot", "/tenders/notice.pdf?download=1")).toBe(true);
  });

  it("obeys the group that names our client over the * group", () => {
    const named = parseRobots("User-agent: *\nAllow: /\n\nUser-agent: balloCRMbot\nDisallow: /");
    expect(robotsAllows(named, "BalloCRMBot", "/anything")).toBe(false);
  });

  it("allows everything when the file is empty or missing", () => {
    expect(robotsAllows(parseRobots(""), "BalloCRMBot", "/x")).toBe(true);
  });

  it("refuses everything when the file says Disallow: / for everyone", () => {
    expect(robotsAllows(parseRobots("User-agent: *\nDisallow: /"), "BalloCRMBot", "/")).toBe(false);
  });
});

describe("hosts that forbid automated access", () => {
  it("covers LinkedIn, Facebook, Instagram, X and TikTok, with subdomains", () => {
    for (const host of [
      "linkedin.com",
      "www.linkedin.com",
      "facebook.com",
      "m.facebook.com",
      "fb.com",
      "instagram.com",
      "x.com",
      "twitter.com",
      "mobile.twitter.com",
      "tiktok.com",
      "www.tiktok.com",
    ]) {
      expect(isBlockedHost(host), host).toBe(true);
    }
    expect(BLOCKED_HOSTS.length).toBeGreaterThanOrEqual(5);
  });

  it("does not block look-alike domains", () => {
    expect(isBlockedHost("notlinkedin.com")).toBe(false);
    expect(isBlockedHost("x.com.zm")).toBe(false);
    expect(isBlockedHost("zppa.org.zm")).toBe(false);
  });
});

describe("private addresses", () => {
  it.each([
    "10.0.0.1",
    "172.16.5.4",
    "172.31.255.255",
    "192.168.1.10",
    "127.0.0.1",
    "169.254.169.254",
    "0.0.0.0",
    "100.64.0.1",
    "::1",
    "::",
    "fc00::1",
    "fd12:3456::1",
    "fe80::1",
    "::ffff:127.0.0.1",
    "::ffff:10.1.2.3",
    // The same two as the URL parser writes them.
    "::ffff:7f00:1",
    "::ffff:a01:203",
  ])("%s is refused", (ip) => {
    expect(isPrivateAddress(ip)).toBe(true);
  });

  it.each([
    "8.8.8.8",
    "41.72.100.1",
    "172.32.0.1",
    "2606:4700::1111",
    "::ffff:8.8.8.8",
    "::ffff:808:808",
  ])("%s is public", (ip) => {
    expect(isPrivateAddress(ip)).toBe(false);
  });

  it("treats anything that is not an IP address as unsafe", () => {
    expect(isPrivateAddress("not-an-ip")).toBe(true);
  });
});

describe("checkFetchUrl", () => {
  it("accepts http and https", () => {
    expect(checkFetchUrl("https://zppa.org.zm/tenders")).toEqual({
      ok: true,
      url: new URL("https://zppa.org.zm/tenders"),
    });
  });

  it.each([
    ["ftp://example.com/a", "SCHEME"],
    ["file:///etc/passwd", "SCHEME"],
    ["https://user:pass@example.com/", "CREDENTIALS"],
    ["not a url", "INVALID_URL"],
    ["https://www.linkedin.com/company/x", "BLOCKED_HOST"],
    ["http://127.0.0.1/admin", "PRIVATE_ADDRESS"],
    ["http://[::1]/", "PRIVATE_ADDRESS"],
    ["http://localhost:3000/", "PRIVATE_ADDRESS"],
  ])("refuses %s (%s)", (url, reason) => {
    expect(checkFetchUrl(url)).toEqual({ ok: false, reason });
  });
});

describe("htmlToText and extractTitle", () => {
  const html = `<!doctype html><html><head><title> Notice &amp; Tenders | ZPPA </title>
    <style>.a{color:red}</style><script>var x = "<p>hidden</p>";</script></head>
    <body><nav>Menu</nav><h1>Supply of fibre</h1><p>Closing&nbsp;date: 12 Jan 2027.</p>
    <p>Lusaka &#8211; Kitwe&#x27;s route</p><noscript>enable js</noscript><svg><text>logo</text></svg>
    <ul><li>Lot 1</li><li>Lot 2</li></ul></body></html>`;

  it("keeps the readable text and drops scripts, styles, noscript and svg", () => {
    const text = htmlToText(html);
    expect(text).toContain("Supply of fibre");
    expect(text).toContain("Closing date: 12 Jan 2027.");
    expect(text).toContain("Lusaka – Kitwe's route");
    expect(text).not.toMatch(/hidden|color:red|enable js|logo/);
  });

  it("puts block elements on their own lines and collapses spaces", () => {
    const lines = htmlToText(html).split("\n");
    expect(lines).toContain("Lot 1");
    expect(lines).toContain("Lot 2");
    expect(htmlToText("<p>a   \n\t b</p>")).toBe("a b");
  });

  it("reads the title, decoded and trimmed", () => {
    expect(extractTitle(html)).toBe("Notice & Tenders | ZPPA");
    expect(extractTitle("<p>no title</p>")).toBeNull();
  });
});

describe("contentHash", () => {
  it("is the same for the same text and differs otherwise", () => {
    expect(contentHash("abc")).toBe(contentHash("abc"));
    expect(contentHash("abc")).not.toBe(contentHash("abd"));
    expect(contentHash("abc")).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("host throttle", () => {
  it("spaces requests to one host by the minimum interval", () => {
    const throttle = createHostThrottle({ minIntervalMs: 1000 });
    expect(throttle.reserve("a.zm", 0)).toBe(0);
    expect(throttle.reserve("a.zm", 0)).toBe(1000);
    expect(throttle.reserve("a.zm", 200)).toBe(2000);
    expect(throttle.reserve("a.zm", 5000)).toBe(5000);
  });

  it("does not hold one host back for another", () => {
    const throttle = createHostThrottle({ minIntervalMs: 1000 });
    throttle.reserve("a.zm", 0);
    expect(throttle.reserve("b.zm", 0)).toBe(0);
  });
});

describe("search cache key and daily quota", () => {
  it("keys by scope, normalised query, options and the UTC day", () => {
    const day = new Date("2026-12-02T23:30:00Z");
    const a = searchCacheKey("org1", "  Fibre  Tender ", { region: "ZM" }, day);
    expect(a).toBe(searchCacheKey("org1", "fibre tender", { region: "ZM" }, day));
    expect(a).not.toBe(searchCacheKey("org2", "fibre tender", { region: "ZM" }, day));
    expect(a).not.toBe(searchCacheKey("org1", "fibre tender", { region: "ZA" }, day));
    expect(a).not.toBe(
      searchCacheKey("org1", "fibre tender", { region: "ZM" }, new Date("2026-12-03T00:30:00Z")),
    );
  });

  it("counts searches per scope per day and stops at the limit", () => {
    const quota = createDailyQuota();
    const day = new Date("2026-12-02T10:00:00Z");
    expect(quota.take("org1", 2, day)).toBe(true);
    expect(quota.take("org1", 2, day)).toBe(true);
    expect(quota.take("org1", 2, day)).toBe(false);
    expect(quota.take("org2", 2, day)).toBe(true);
    expect(quota.used("org1", day)).toBe(2);
    expect(quota.take("org1", 2, new Date("2026-12-03T10:00:00Z"))).toBe(true);
  });
});

describe("dedupeResults", () => {
  it("keeps the first result for each URL, ignoring the fragment and a trailing slash", () => {
    const r = (url: string, title = url) => ({ url, title, snippet: "", publishedAt: null });
    expect(
      dedupeResults([
        r("https://a.zm/x/", "first"),
        r("https://a.zm/x#top"),
        r("https://a.zm/y"),
      ]).map((x) => x.title),
    ).toEqual(["first", "https://a.zm/y"]);
  });
});
