// integrations module - web fetch and search, pure rules (E13-07). Network code is in
// fetch-page.ts and search.ts; everything here is deterministic and unit-tested.

import { createHash } from "node:crypto";
import { isIP } from "node:net";

import type { FetchRefusal, SearchOptions, SearchResult } from "./types";

/** The name our fetcher gives in User-Agent and matches in robots.txt. Generic on purpose. */
export const CLIENT_NAME = "BalloCRMBot";

// ---------------------------------------------------------------------------------------------
// robots.txt
// ---------------------------------------------------------------------------------------------

type RobotsRule = { allow: boolean; path: string };
type RobotsGroup = { agents: string[]; rules: RobotsRule[] };
export type Robots = { groups: RobotsGroup[] };

/** Parses robots.txt into groups of user agents and their Allow/Disallow rules. */
export function parseRobots(text: string): Robots {
  const groups: RobotsGroup[] = [];
  let current: RobotsGroup | null = null;
  let lastWasAgent = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, "").trim();
    const sep = line.indexOf(":");
    if (sep < 0) continue;
    const field = line.slice(0, sep).trim().toLowerCase();
    const value = line.slice(sep + 1).trim();
    if (field === "user-agent") {
      if (!current || !lastWasAgent) {
        current = { agents: [], rules: [] };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (!current || (field !== "allow" && field !== "disallow")) continue;
    // "Disallow:" with no path allows everything, so it adds no rule.
    if (value === "") continue;
    current.rules.push({ allow: field === "allow", path: value });
  }
  return { groups };
}

function ruleMatches(rulePath: string, path: string): boolean {
  const anchored = rulePath.endsWith("$");
  const body = anchored ? rulePath.slice(0, -1) : rulePath;
  const pattern = body
    .split("*")
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");
  return new RegExp(`^${pattern}${anchored ? "$" : ""}`).test(path);
}

/**
 * Whether `agent` may fetch `path` (path plus query). The group naming the agent wins over `*`;
 * within it the longest matching rule wins, and Allow wins a tie.
 */
export function robotsAllows(robots: Robots, agent: string, path: string): boolean {
  const name = agent.toLowerCase();
  const group =
    robots.groups.find((g) => g.agents.some((a) => a !== "*" && name.includes(a))) ??
    robots.groups.find((g) => g.agents.includes("*"));
  if (!group) return true;
  let best: RobotsRule | null = null;
  for (const rule of group.rules) {
    if (!ruleMatches(rule.path, path)) continue;
    if (
      !best ||
      rule.path.length > best.path.length ||
      (rule.path.length === best.path.length && rule.allow)
    ) {
      best = rule;
    }
  }
  return best ? best.allow : true;
}

// ---------------------------------------------------------------------------------------------
// Which URLs may be fetched at all
// ---------------------------------------------------------------------------------------------

/** Networks whose terms forbid automated access. Never fetched, whatever robots.txt says. */
export const BLOCKED_HOSTS = [
  "linkedin.com",
  "facebook.com",
  "fb.com",
  "instagram.com",
  "x.com",
  "twitter.com",
  "tiktok.com",
] as const;

export function isBlockedHost(host: string): boolean {
  const h = host.toLowerCase().replace(/\.$/, "");
  return BLOCKED_HOSTS.some((b) => h === b || h.endsWith(`.${b}`));
}

function ipv4Private(ip: string): boolean {
  const [a, b] = ip.split(".").map(Number) as [number, number, number, number];
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    a >= 224
  );
}

/**
 * Whether an address must not be fetched: loopback, private, link-local, carrier-grade NAT,
 * multicast and reserved ranges, for IPv4, IPv6 and IPv4-mapped IPv6. Anything that is not an IP
 * address is treated as unsafe.
 */
export function isPrivateAddress(ip: string): boolean {
  const kind = isIP(ip);
  if (kind === 4) return ipv4Private(ip);
  if (kind !== 6) return true;
  const lower = ip.toLowerCase();
  const mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return ipv4Private(mapped[1]!);
  // The URL parser writes an IPv4-mapped address in hex: [::ffff:127.0.0.1] -> [::ffff:7f00:1].
  const hex = lower.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (hex) {
    const [hi, lo] = [parseInt(hex[1]!, 16), parseInt(hex[2]!, 16)];
    return ipv4Private(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
  }
  if (lower === "::" || lower === "::1") return true;
  const first = parseInt(lower.split(":")[0] || "0", 16);
  return (
    (first & 0xfe00) === 0xfc00 || // unique local fc00::/7
    (first & 0xffc0) === 0xfe80 || // link-local fe80::/10
    (first & 0xff00) === 0xff00 // multicast
  );
}

export type UrlCheck = { ok: true; url: URL } | { ok: false; reason: FetchRefusal };

/**
 * The checks that need no network: http or https only, no credentials, not a blocked network,
 * not a literal private address or localhost. The address a host name resolves to is checked
 * again at fetch time (fetch-page.ts), so DNS cannot point us inside.
 */
export function checkFetchUrl(raw: string): UrlCheck {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, reason: "INVALID_URL" };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return { ok: false, reason: "SCHEME" };
  if (url.username || url.password) return { ok: false, reason: "CREDENTIALS" };
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (isBlockedHost(host)) return { ok: false, reason: "BLOCKED_HOST" };
  if (host === "localhost" || host.endsWith(".localhost")) {
    return { ok: false, reason: "PRIVATE_ADDRESS" };
  }
  if (isIP(host) && isPrivateAddress(host)) return { ok: false, reason: "PRIVATE_ADDRESS" };
  return { ok: true, url };
}

// ---------------------------------------------------------------------------------------------
// HTML to text
// ---------------------------------------------------------------------------------------------

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: String.fromCodePoint(0x2013),
  mdash: String.fromCodePoint(0x2014),
  hellip: String.fromCodePoint(0x2026),
  rsquo: String.fromCodePoint(0x2019),
  lsquo: String.fromCodePoint(0x2018),
  rdquo: String.fromCodePoint(0x201d),
  ldquo: String.fromCodePoint(0x201c),
  copy: String.fromCodePoint(0xa9),
};

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
    if (code[0] === "#") {
      const n =
        code[1] === "x" || code[1] === "X" ? parseInt(code.slice(2), 16) : Number(code.slice(1));
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : whole;
    }
    return NAMED_ENTITIES[code.toLowerCase()] ?? whole;
  });
}

const DROPPED = /<(script|style|noscript|svg|template|iframe|head)\b[\s\S]*?<\/\1\s*>/gi;
const BLOCK =
  /<\/?(p|div|br|li|ul|ol|h[1-6]|tr|td|th|table|section|article|header|footer|nav|aside|main|blockquote|pre|dt|dd|hr|form|title)\b[^>]*>/gi;

/** The readable text of an HTML page: one line per block, spaces collapsed, entities decoded. */
export function htmlToText(html: string): string {
  const text = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(DROPPED, " ")
    // Line breaks in the source are only spaces; block elements make the lines.
    .replace(/\s+/g, " ")
    .replace(BLOCK, "\n")
    .replace(/<[^>]+>/g, " ");
  return decodeEntities(text)
    .replace(/ /g, " ")
    .split("\n")
    .map((line) => line.replace(/[ \t\f\v\r]+/g, " ").trim())
    .filter(Boolean)
    .join("\n");
}

export function extractTitle(html: string): string | null {
  const match = html.match(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i);
  if (!match) return null;
  const title = decodeEntities(match[1]!).replace(/\s+/g, " ").trim();
  return title || null;
}

export function contentHash(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

// ---------------------------------------------------------------------------------------------
// Throttle, cache and quota
// ---------------------------------------------------------------------------------------------

export type HostThrottle = {
  /** Reserves the next slot for `host`; returns the time (ms) the request may start. */
  reserve(host: string, now: number): number;
};

/** At most one request per host per `minIntervalMs`, in order of reservation. */
export function createHostThrottle(opts: { minIntervalMs: number }): HostThrottle {
  const next = new Map<string, number>();
  return {
    reserve(host, now) {
      const at = Math.max(now, next.get(host) ?? 0);
      next.set(host, at + opts.minIntervalMs);
      return at;
    },
  };
}

function utcDay(at: Date): string {
  return at.toISOString().slice(0, 10);
}

export function normaliseQuery(query: string): string {
  return query.trim().replace(/\s+/g, " ").toLowerCase();
}

/** One cache entry per scope (organisation), query, options and UTC day. */
export function searchCacheKey(
  scope: string,
  query: string,
  opts: SearchOptions,
  at: Date,
): string {
  return JSON.stringify([
    scope,
    normaliseQuery(query),
    opts.region ?? null,
    opts.since ?? null,
    opts.limit ?? null,
    utcDay(at),
  ]);
}

export type DailyQuota = {
  /** Counts one use for `scope` today; false (and not counted) once `limit` is reached. */
  take(scope: string, limit: number, at: Date): boolean;
  used(scope: string, at: Date): number;
};

export function createDailyQuota(): DailyQuota {
  const counts = new Map<string, number>();
  const key = (scope: string, at: Date) => `${scope}|${utcDay(at)}`;
  return {
    take(scope, limit, at) {
      const k = key(scope, at);
      const n = counts.get(k) ?? 0;
      if (n >= limit) return false;
      counts.set(k, n + 1);
      return true;
    },
    used(scope, at) {
      return counts.get(key(scope, at)) ?? 0;
    },
  };
}

function resultKey(url: string): string {
  try {
    const u = new URL(url);
    u.hash = "";
    return u.toString().replace(/\/$/, "");
  } catch {
    return url;
  }
}

export function dedupeResults(results: SearchResult[]): SearchResult[] {
  const seen = new Set<string>();
  return results.filter((r) => {
    const k = resultKey(r.url);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
